import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

/**
 * Registers the network-builder MCP server with the Claude desktop app by editing its claude_desktop_config.json.
 * Claude Desktop starts MCP servers without your shell's PATH, so the command is always an absolute path
 * (the launcher from `paths()`: node + dist/bin.js, or the installed wrapper).
 */

export const DESKTOP_SERVER_NAME = 'network-builder';

export function desktopConfigPath(env: NodeJS.ProcessEnv = process.env): string {
  return env.NB_CLAUDE_DESKTOP_CONFIG || path.join(os.homedir(), 'Library', 'Application Support', 'Claude', 'claude_desktop_config.json');
}

/** the desktop app is installed (or has been run) on this Mac */
export function desktopInstalled(env: NodeJS.ProcessEnv = process.env): boolean {
  if (env.NB_CLAUDE_DESKTOP_CONFIG) return true;
  return (
    existsSync(path.dirname(desktopConfigPath(env))) ||
    existsSync('/Applications/Claude.app') ||
    existsSync(path.join(os.homedir(), 'Applications', 'Claude.app'))
  );
}

type DesktopConfig = { mcpServers?: Record<string, { command: string; args?: string[]; env?: Record<string, string> }> } & Record<string, unknown>;

function readConfig(file: string): DesktopConfig {
  if (!existsSync(file)) return {};
  const raw = readFileSync(file, 'utf8').trim();
  if (!raw) return {};
  const parsed = JSON.parse(raw) as unknown;
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error(`${file} is not a JSON object`);
  return parsed as DesktopConfig;
}

function writeConfig(file: string, cfg: DesktopConfig): void {
  mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.nb-tmp`;
  writeFileSync(tmp, `${JSON.stringify(cfg, null, 2)}\n`);
  renameSync(tmp, file);
}

/** the server entry for this launcher, e.g. { command: '/opt/homebrew/bin/node', args: ['/…/dist/bin.js', 'mcp'] } */
export function desktopEntry(launcher: string[]): { command: string; args: string[] } {
  return { command: launcher[0]!, args: [...launcher.slice(1), 'mcp'] };
}

/** registered and pointing at this launcher */
export function desktopRegistered(launcher: string[], env: NodeJS.ProcessEnv = process.env): boolean {
  try {
    const cur = readConfig(desktopConfigPath(env)).mcpServers?.[DESKTOP_SERVER_NAME];
    const want = desktopEntry(launcher);
    return Boolean(cur) && cur!.command === want.command && JSON.stringify(cur!.args ?? []) === JSON.stringify(want.args);
  } catch {
    return false;
  }
}

/** add or update the entry, keeping every other server and setting; keeps any env the user set on it */
export function registerDesktop(launcher: string[], env: NodeJS.ProcessEnv = process.env): void {
  const file = desktopConfigPath(env);
  const cfg = readConfig(file);
  const prev = cfg.mcpServers?.[DESKTOP_SERVER_NAME];
  cfg.mcpServers = { ...(cfg.mcpServers ?? {}), [DESKTOP_SERVER_NAME]: { ...desktopEntry(launcher), ...(prev?.env ? { env: prev.env } : {}) } };
  writeConfig(file, cfg);
}

/** remove the entry; true if there was one */
export function unregisterDesktop(env: NodeJS.ProcessEnv = process.env): boolean {
  const file = desktopConfigPath(env);
  if (!existsSync(file)) return false;
  const cfg = readConfig(file);
  if (!cfg.mcpServers?.[DESKTOP_SERVER_NAME]) return false;
  delete cfg.mcpServers[DESKTOP_SERVER_NAME];
  writeConfig(file, cfg);
  return true;
}
