import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { desktopRegistered, registerDesktop, unregisterDesktop } from '../src/setup/claude-desktop';

const launcher = ['/opt/homebrew/bin/node', '/x/network-builder/dist/bin.js'];

function tmpEnv(initial?: unknown): { env: NodeJS.ProcessEnv; file: string } {
  const file = path.join(mkdtempSync(path.join(os.tmpdir(), 'nb-desktop-')), 'Claude', 'claude_desktop_config.json');
  if (initial !== undefined) {
    mkdirSync(path.dirname(file), { recursive: true });
    writeFileSync(file, JSON.stringify(initial));
  }
  return { env: { NB_CLAUDE_DESKTOP_CONFIG: file }, file };
}

describe('Claude Desktop MCP registration', () => {
  it('creates the config when there is none', () => {
    const { env, file } = tmpEnv();
    expect(desktopRegistered(launcher, env)).toBe(false);
    registerDesktop(launcher, env);
    expect(JSON.parse(readFileSync(file, 'utf8'))).toEqual({
      mcpServers: { 'network-builder': { command: '/opt/homebrew/bin/node', args: ['/x/network-builder/dist/bin.js', 'mcp'] } },
    });
    expect(desktopRegistered(launcher, env)).toBe(true);
  });

  it('keeps other servers, preferences and the entry env; updates a stale path', () => {
    const { env, file } = tmpEnv({
      mcpServers: { other: { command: 'x' }, 'network-builder': { command: 'node', args: ['/old/bin.js', 'mcp'], env: { NETWORK_BUILDER_HOME: '/d' } } },
      preferences: { a: 1 },
    });
    expect(desktopRegistered(launcher, env)).toBe(false);
    registerDesktop(launcher, env);
    const cfg = JSON.parse(readFileSync(file, 'utf8'));
    expect(cfg.preferences).toEqual({ a: 1 });
    expect(cfg.mcpServers.other).toEqual({ command: 'x' });
    expect(cfg.mcpServers['network-builder'].env).toEqual({ NETWORK_BUILDER_HOME: '/d' });
    expect(desktopRegistered(launcher, env)).toBe(true);
  });

  it('unregisters only its own entry', () => {
    const { env, file } = tmpEnv({ mcpServers: { other: { command: 'x' } } });
    registerDesktop(launcher, env);
    expect(unregisterDesktop(env)).toBe(true);
    expect(JSON.parse(readFileSync(file, 'utf8')).mcpServers).toEqual({ other: { command: 'x' } });
    expect(unregisterDesktop(env)).toBe(false);
  });
});
