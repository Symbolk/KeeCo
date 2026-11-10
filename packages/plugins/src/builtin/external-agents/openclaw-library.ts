import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { readFile, mkdtemp, rm, lstat } from 'node:fs/promises';
import { basename, isAbsolute, join } from 'node:path';
import { userInfo, tmpdir } from 'node:os';
import type { ExternalAgentLibrary, NativeAgentHistory } from '@keeco/contracts';
import type { DesktopAgentConnectionConfig } from './desktop-connection.js';
import { discoverNativeAcp } from './native-acp-config.js';
import { record } from './desktop-rpc.js';

import { NativeHistoryCollector, nativeMessageText } from './native-history.js';

const execute = promisify(execFile);
export function openClawCatalog(
  agents: unknown,
  inventory: unknown,
  version = 'unversioned'
): ExternalAgentLibrary {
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
      version,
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
  async history(ref: string): Promise<NativeAgentHistory> {
    const source = (await this.read()).sessions.find((row) => row.externalRef === ref);
    if (!source) throw new Error('native_session_not_found');
    const config =
      this.configured === undefined
        ? (await discoverNativeAcp('openclaw', userInfo().homedir, process.env.PATH ?? '')).config
        : this.configured;
    if (!config?.nativeAcp) throw new Error('native_catalog_unavailable');
    const agent = ref.split(':')[1];
    if (!agent || !ref.startsWith(`agent:${agent}:`)) throw new Error('native_session_invalid');
    const root = await mkdtemp(join(tmpdir(), 'keeco-native-history-'));
    try {
      const job = execute(
        config.executable,
        [
          config.entrypoint,
          'sessions',
          'export-trajectory',
          '--json',
          '--session-key',
          ref,
          '--agent',
          agent,
          '--workspace',
          root,
          '--output',
          'history'
        ],
        {
          env: {
            HOME: userInfo().homedir,
            PATH: process.env.PATH,
            ...config.nativeAcp.environment
          },
          timeout: 30_000,
          maxBuffer: 4 * 1024 * 1024,
          signal: this.abort.signal
        }
      );
      this.pending.add(job);
      try {
        await job;
      } finally {
        this.pending.delete(job);
      }
      const path = join(root, '.openclaw/trajectory-exports/history/events.jsonl');
      const info = await lstat(path);
      if (!info.isFile() || info.isSymbolicLink() || info.size > 16 * 1024 * 1024)
        throw new Error('native_history_size_limit');
      const history = new NativeHistoryCollector();
      const seen = new Set<string>();
      for (const line of (await readFile(path, 'utf8')).split('\n')) {
        if (!line.trim()) continue;
        const event = record(JSON.parse(line));
        if (
          event.source !== 'transcript' ||
          !['user.message', 'assistant.message'].includes(String(event.type))
        )
          continue;
        if (typeof event.entryId !== 'string' || seen.has(event.entryId)) continue;
        seen.add(event.entryId);
        const message = record(record(event.data).message);
        if (message.role === 'user' || message.role === 'assistant')
          history.add(
            message.role === 'user' ? 'input' : 'agent',
            nativeMessageText(message.content)
          );
      }
      return history.result();
    } finally {
      await rm(root, { recursive: true, force: true });
    }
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
      const manifest = record(
        JSON.parse(await readFile(join(config.resourceRoot, 'package.json'), 'utf8'))
      );
      if (typeof manifest.version !== 'string') return empty;
      return openClawCatalog(
        await call(['agents', 'list', '--json']),
        await call(['sessions', '--all-agents', '--json', '--limit', '500']),
        manifest.version
      );
    } catch {
      return empty;
    }
  }
}
