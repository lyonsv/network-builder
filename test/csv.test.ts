import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  LINKEDIN_CONNECTIONS_HEADERS,
  mapColumns,
  missingLinkedInConnectionHeaders,
  normalizeDate,
  parsePeopleCsv,
  personId,
  readPeopleCsv,
} from '../src/io/csv';

const fixture = readFileSync(path.join(__dirname, 'fixtures/linkedin-connections.csv'), 'utf8');

describe('parsePeopleCsv (LinkedIn export)', () => {
  const r = parsePeopleCsv(fixture);

  it('detects header after Notes preamble', () => {
    expect(r.headerRow).toBe(3);
    expect(r.columnMap).toEqual({
      firstName: 'First Name',
      lastName: 'Last Name',
      url: 'URL',
      email: 'Email Address',
      company: 'Company',
      title: 'Position',
      connectedOn: 'Connected On',
    });
  });

  it('parses people, dedupes, skips blanks', () => {
    expect(r.people.map((p) => p.fullName)).toEqual(['Jane Doe', 'John Smith', 'Ada Lovelace', 'Grace Hopper']);
    expect(r.skipped).toBe(1); // duplicate Jane (trailing slash URL)
  });

  it('handles quoted commas and dates', () => {
    const john = r.people[1]!;
    expect(john.company).toBe('Widgets, Inc.');
    expect(john.connectedOn).toBe('2021-03-15');
    expect(r.people[0]!.connectedOn).toBe('2026-11-04');
    expect(r.people[3]!.connectedOn).toBe('2019-09-10');
  });

  it('has stable ids', () => {
    expect(r.people[0]!.id).toBe(personId('https://www.linkedin.com/in/janedoe/', 'x', 'y'));
    expect(r.people[0]!.id).toMatch(/^[0-9a-f]{12}$/);
    expect(parsePeopleCsv(fixture).people.map((p) => p.id)).toEqual(r.people.map((p) => p.id));
    // no URL -> name|company fallback
    expect(r.people[2]!.id).toBe(personId('', 'Ada Lovelace', 'Analytical Engines'));
  });
});

describe('header variants', () => {
  it('handles Name,Title,LinkedIn,Connection Date with BOM', () => {
    const text = '﻿Name,Title,LinkedIn,Connection Date\nMary Ann Smith,VP Eng,https://linkedin.com/in/mas,2024-02-03\n';
    const r = parsePeopleCsv(text);
    expect(r.headerRow).toBe(0);
    expect(r.columnMap).toMatchObject({ fullName: 'Name', title: 'Title', url: 'LinkedIn', connectedOn: 'Connection Date' });
    const p = r.people[0]!;
    expect(p.firstName).toBe('Mary');
    expect(p.lastName).toBe('Ann Smith');
    expect(p.connectedOn).toBe('2024-02-03');
  });

  it('puts unmapped columns in extra', () => {
    const r = parsePeopleCsv('Name,URL,Notes\nBob,https://x.com/bob,met at conf\n');
    expect(r.people[0]!.extra).toEqual({ Notes: 'met at conf' });
  });

  it('mapColumns falls back to a linkedin url/profile/link header', () => {
    expect(mapColumns(['Full Name', 'LinkedIn Profile Link']).url).toBe('LinkedIn Profile Link');
    expect(mapColumns(['Name', 'LinkedIn Link']).url).toBe('LinkedIn Link');
  });

  it('does not map a non-URL linkedin column (e.g. headline) as the URL', () => {
    const m = mapColumns(['Name', 'LinkedIn Headline', 'Company']);
    expect(m.url).toBeUndefined();
  });
});

describe('normalizeDate', () => {
  it('is timezone independent', () => {
    const prev = process.env.TZ;
    try {
      for (const tz of ['America/Los_Angeles', 'Pacific/Auckland', 'UTC']) {
        process.env.TZ = tz;
        expect(normalizeDate('2024')).toBe('2024');
        expect(normalizeDate('Mon, 15 Jan 2024 02:00:00 GMT')).toBe('2024-01-15');
        expect(normalizeDate('04 Nov 2026')).toBe('2026-11-04');
      }
    } finally {
      if (prev === undefined) delete process.env.TZ;
      else process.env.TZ = prev;
    }
  });

  it.each([
    ['04 Nov 2026', '2026-11-04'],
    ['2026-11-04', '2026-11-04'],
    ['11/04/2026', '2026-11-04'],
    ['1 September 2023', '2023-09-01'],
    ['', ''],
    ['not a date', 'not a date'],
    // partial dates are kept raw instead of shifting to the previous day in western timezones
    ['2024', '2024'],
    ['2024-01', '2024-01'],
    // impossible days are rejected rather than normalised
    ['2024-02-31', '2024-02-31'],
    ['31/02/2024', '31/02/2024'],
    // explicit zone: calendar date as written
    ['Mon, 15 Jan 2024 02:00:00 GMT', '2024-01-15'],
    ['2024-01-15T23:30:00Z', '2024-01-15'],
  ])('%s -> %s', (input, out) => {
    expect(normalizeDate(input)).toBe(out);
  });
});

describe('LinkedIn Connections.csv', () => {
  const headers = LINKEDIN_CONNECTIONS_HEADERS.join(',');

  it('recognises the exact seven headers', () => {
    expect(missingLinkedInConnectionHeaders([...LINKEDIN_CONNECTIONS_HEADERS])).toEqual([]);
    // header spelling/case/punctuation differences still count
    expect(missingLinkedInConnectionHeaders(['first name', 'LAST NAME', 'Url', 'Email  Address', 'Company', 'Position', 'Connected On'])).toEqual([]);
  });

  it('names a missing column instead of failing silently', () => {
    const text = 'First Name,Last Name,URL,Email Address,Company,Connected On\nJane,Doe,https://www.linkedin.com/in/janedoe,,Acme Ventures,04 Nov 2026\n';
    const r = parsePeopleCsv(text);
    expect(r.warnings.join('\n')).toContain('missing: Position');
    expect(r.people).toHaveLength(1);
  });

  it('parses CRLF with a BOM and the Notes preamble', () => {
    const text =
      '\uFEFFNotes:\r\nsome explanation\r\n\r\n' +
      `${headers}\r\n` +
      'Jane,Doe,https://www.linkedin.com/in/janedoe,jane@example.com,Acme Ventures,Partner,04 Nov 2026\r\n';
    const r = parsePeopleCsv(text);
    expect(r.headerRow).toBe(3);
    expect(r.people).toHaveLength(1);
    expect(r.people[0]!.title).toBe('Partner');
    expect(r.people[0]!.connectedOn).toBe('2026-11-04');
  });

  it('normalises dotted dates', () => {
    expect(normalizeDate('04.11.2026')).toBe('2026-11-04');
  });
});

describe('Chrome exporter CSV (still supported)', () => {
  it('maps its Headline column to the title and keeps the URL', () => {
    const text =
      'First Name,Last Name,Headline,Company,URL,Email Address,Connected On\n' +
      'Mary,Ann Smith,VP Engineering,Northwind,https://www.linkedin.com/in/mas,,2024-02-03\n';
    const r = parsePeopleCsv(text);
    expect(r.columnMap).toMatchObject({ title: 'Headline', url: 'URL', connectedOn: 'Connected On' });
    expect(r.people[0]!.fullName).toBe('Mary Ann Smith');
    expect(r.people[0]!.title).toBe('VP Engineering');
    expect(r.people[0]!.connectedOn).toBe('2024-02-03');
  });
});

describe('readPeopleCsv', () => {
  let dir = '';
  afterEach(() => {
    if (dir) rmSync(dir, { recursive: true, force: true });
    dir = '';
  });

  it('reads a Connections.csv from disk', async () => {
    dir = mkdtempSync(path.join(os.tmpdir(), 'nb-csv-'));
    const file = path.join(dir, 'Connections.csv');
    writeFileSync(file, `${LINKEDIN_CONNECTIONS_HEADERS.join(',')}\nJane,Doe,https://www.linkedin.com/in/janedoe,,Acme Ventures,Partner,04 Nov 2026\n`);
    const { result } = await readPeopleCsv(file);
    expect(result.people).toHaveLength(1);
  });

  it('refuses a ZIP with an instruction instead of parsing it', async () => {
    dir = mkdtempSync(path.join(os.tmpdir(), 'nb-csv-'));
    const file = path.join(dir, 'Basic_LinkedInDataExport.zip');
    writeFileSync(file, Buffer.from([0x50, 0x4b, 0x03, 0x04, 0x14, 0x00, 0x00, 0x00]));
    await expect(readPeopleCsv(file)).rejects.toThrow(/Unzip it and choose Connections\.csv/);
  });
});
