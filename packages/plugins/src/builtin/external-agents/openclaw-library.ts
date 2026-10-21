import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { basename, isAbsolute } from 'node:path';
import { userInfo } from 'node:os';
import type { ExternalAgentLibrary } from '@keeco/contracts';
import type { DesktopAgentConnectionConfig } from './desktop-connection.js';
import { discoverNativeAcp } from './native-acp-config.js';
import { record } from './desktop-rpc.js';

const execute = promisify(execFile);
export function openClawCatalog(agents: unknown, inventory: unknown): ExternalAgentLibrary {
  const data = record(inventory);
  if (!Array.isArray(agents) || !Array.isArray(data.sessions))
    throw new Error('native_catalog_invalid_response');
  const paths = new Map<string, string>();
  for (const raw of agents) {
    const agent = record(raw);
    if (
      typeof agent.id === 'string' &&
      typeof agent.workspace === 'string' &&
      isAbsolute(agent.workspace)
    )
      paths.set(agent.id, agent.workspace);
  }
  const seen = new Set<string>();
  const sessions: ExternalAgentLibrary['sessions'] = [];
  for (const raw of data.sessions.slice(0, 500)) {
    const row = record(raw);
    if (
      typeof row.key !== 'string' ||
      row.key.length > 4096 ||
      seen.has(row.key) ||
      typeof row.agentId !== 'string' ||
      !row.key.startsWith(`agent:${row.agentId}:`)
    )
      continue;
    seen.add(row.key);
    const path =
      typeof row.cwd === 'string' && isAbsolute(row.cwd)
        ? row.cwd
        : (paths.get(row.agentId) ?? null);
    const title = [row.label, row.displayName, row.title].find(
      (value) => typeof value === 'string' && value.trim()
    );
    sessions.push({
      externalRef: row.key,
      title:
        typeof title === 'string' ? title.slice(0, 300) : `${row.agentId} · ${row.kind ?? '会话'}`,
      projectPath: path,
      updatedAt:
        typeof row.updatedAt === 'number' && row.updatedAt > 0 && row.updatedAt < 8.64e15
          ? new Date(row.updatedAt).toISOString()
          : null
    });
  }
  return {
    provider: 'openclaw',
    state: 'ready',
    source: 'native-protocol',
    readOnly: true,
    canResume: false,
    protocol: {
      name: 'openclaw-cli',
      version: '1',
      verifiedMethods: ['agents list --json', 'sessions --all-agents --json']
    },
    truncated: data.hasMore === true || data.sessions.length > 500,
    projects: [
      ...new Set([
        ...paths.values(),
        ...sessions.flatMap((row) => (row.projectPath ? [row.projectPath] : []))
      ])
    ].map((path) => ({ path, name: basename(path) || path })),
    sessions
  };
}

/** Explicit native CLI inventory: no Gateway startup, inference, or private database reads. */
export class OpenClawNativeLibrary {
  private readonly abort = new AbortController();
  private readonly pending = new Set<Promise<unknown>>();
  constructor(private readonly configured?: DesktopAgentConnectionConfig | null) {}
  async close() {
    this.abort.abort();
    await Promise.allSettled(this.pending);
  }
  async read(): Promise<ExternalAgentLibrary> {
    if (this.abort.signal.aborted) throw new Error('native_catalog_plugin_closed');
    const empty: ExternalAgentLibrary = {
      provider: 'openclaw',
      state: 'unavailable',
      source: 'native-protocol',
      readOnly: true,
      canResume: false,
      truncated: false,
      projects: [],
      sessions: []
    };
    const config =
      this.configured === undefined
        ? (await discoverNativeAcp('openclaw', userInfo().homedir, process.env.PATH ?? '')).config
        : this.configured;
    if (!config?.nativeAcp) return empty;
    const call = async (args: string[]) => {
      const job = execute(config.executable, [config.entrypoint, ...args], {
        env: { HOME: userInfo().homedir, PATH: process.env.PATH, ...config.nativeAcp!.environment },
        timeout: 30_000,
        maxBuffer: 4 * 1024 * 1024,
        signal: this.abort.signal
      });
      this.pending.add(job);
      try {
        return JSON.parse((await job).stdout) as unknown;
      } finally {
        this.pending.delete(job);
      }
    };
    try {
      return openClawCatalog(
        await call(['agents', 'list', '--json']),
        await call(['sessions', '--all-agents', '--json', '--limit', '500'])
      );
    } catch {
      return empty;
    }
  }
}
