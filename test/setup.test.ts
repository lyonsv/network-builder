import { mkdtempSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { checklist, type SetupState } from '../src/setup/checks';
import { latestExport } from '../src/setup/wizard';

let dir = '';
beforeEach(() => {
  dir = mkdtempSync(path.join(os.tmpdir(), 'nb-setup-'));
});
afterEach(() => {
  if (dir) rmSync(dir, { recursive: true, force: true });
  dir = '';
});

const touch = (name: string, content = 'x'): string => {
  const f = path.join(dir, name);
  writeFileSync(f, content);
  return f;
};

describe('latestExport (Downloads watcher)', () => {
  it('finds Connections.csv, including a numbered copy', () => {
    touch('notes.txt');
    const a = touch('Connections (1).csv');
    expect(latestExport(0, dir)).toBe(a);
  });

  it('still recognises the old exporter filename', () => {
    const f = touch('linkedin-connections-2026-11-24.csv');
    expect(latestExport(0, dir)).toBe(f);
  });

  it('never picks a zip or a half-downloaded file', () => {
    touch('Basic_LinkedInDataExport.zip');
    touch('Connections.csv.crdownload');
    touch('Connections.csv.download');
    expect(latestExport(0, dir)).toBeUndefined();
  });

  it('finds a freshly extracted file even when its mtime is old', () => {
    const old = touch('Connections.csv');
    const past = new Date(Date.now() - 3 * 86_400_000);
    utimesSync(old, past, past);
    // mtime is old, but ctime (when it appeared here) is now — a CSV unzipped from an old archive is still found.
    expect(latestExport(Date.now() - 60_000, dir)).toBe(old);
  });

  it('returns the newest match', () => {
    const older = touch('Connections.csv');
    const past = new Date(Date.now() - 60_000);
    utimesSync(older, past, past);
    const newer = touch('linkedin-connections-2026-11-24.csv');
    expect(latestExport(0, dir)).toBe(newer);
  });

  it('returns undefined for a missing folder', () => {
    expect(latestExport(0, path.join(dir, 'nope'))).toBeUndefined();
  });
});

describe('setup checklist', () => {
  const state: SetupState = {
    version: '0.0.0',
    node: { ok: true, version: '22.21.0' },
    claude: { installed: true, loggedIn: true },
    mcp: { registered: true, current: true },
    ahoy: { connected: true },
    skill: { installed: true, current: true, path: '/tmp/skill' },
    app: { supported: true, installed: true, version: '0.0.0', path: '/Applications/Network Builder.app' },
    chrome: { installed: true, exporter: false, capture: true, exporterDir: '/tmp/exporter', captureDir: '/tmp/capture' },
    people: 0,
    dataDir: '/tmp/data',
  };

  it('asks for a connections CSV when nobody is imported, and keeps the exporter optional', () => {
    const items = checklist(state);
    const people = items.find((i) => i.id === 'people')!;
    expect(people.done).toBe(false);
    expect(people.todo).toContain('Connections.csv');
    expect(people.todo).toMatch(/exporter/i);
    // the exporter is an alternative, never a required step of its own
    expect(items.some((i) => !i.optional && /exporter/i.test(i.label))).toBe(false);
  });

  it('marks people done once something is imported', () => {
    expect(checklist({ ...state, people: 42 }).find((i) => i.id === 'people')!.done).toBe(true);
  });
});
