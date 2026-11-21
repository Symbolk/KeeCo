import { basename, isAbsolute, join } from 'node:path';
import { mkdir, mkdtemp, realpath, rm } from 'node:fs/promises';
import { userInfo, tmpdir } from 'node:os';
import type { ExternalAgentLibrary, NativeAgentHistory } from '@keeco/contracts';
import { NativeHistoryCollector } from './native-history.js';
import { object } from './rpc.js';
import { DesktopAgentRpc, record } from './desktop-rpc.js';
import { spawnProtocolProcess, nativeDesktopProfile } from '@keeco/agent-runtime';
import { discoverNativeAcp, type NativeAcpProvider } from './native-acp-config.js';
import { authenticateNativeAcp } from './native-acp-auth.js';
import type { DesktopAgentConnectionConfig } from './desktop-connection.js';

type CatalogClient = {
  request(method: string, params: Record<string, unknown>): Promise<Record<string, unknown>>;
  notifications?: Set<(method: string, params: Record<string, unknown>) => void>;
  close(): Promise<void>;
};
/** Native catalog and negotiated ACP replay; never creates a session or prompts a model. */
export class NativeAcpLibrary {
  private closed = false;
  private readonly clients = new Set<CatalogClient>();
  constructor(
    private readonly provider: NativeAcpProvider,
    private readonly connect?: () => Promise<CatalogClient>,
    private readonly configured?: DesktopAgentConnectionConfig | null | undefined
  ) {}
  async close() {
    this.closed = true;
    await Promise.allSettled([...this.clients].map((client) => client.close()));
  }
  private async client(project?: string): Promise<CatalogClient> {
    if (this.connect) return this.connect();
    const { config, installed } =
      this.configured !== undefined
        ? { config: this.configured, installed: !!this.configured }
        : await discoverNativeAcp(this.provider, userInfo().homedir, process.env.PATH ?? '');
    if (!config?.nativeAcp)
      throw new Error(installed ? 'native_catalog_unavailable' : 'native_catalog_not_found');
    let temporary: string | undefined;
    let command = config.executable,
      args = config.nativeAcp.args;
    if (this.provider === 'cursor') {
      temporary = await realpath(await mkdtemp(join(tmpdir(), 'keeco-cursor-catalog-')));
      try {
        const directory = join(temporary, 'profile'),
          emptyProject = join(temporary, 'workspace');
        await mkdir(directory);
        await mkdir(emptyProject);
        const sandbox = await nativeDesktopProfile({
          directory,
          project: project ?? emptyProject,
          executable: config.executable,
          runtimeExecutable: config.executable,
          readRoots: config.nativeAcp.readRoots,
          stateRoots: config.nativeAcp.stateRoots,
          socketRoot: directory,
          allowRuntimeChildren: false
        });
        command = sandbox.command;
        args = [...sandbox.args, ...args];
      } catch (error) {
        await rm(temporary, { recursive: true, force: true });
        throw error;
      }
    }
    const owner = spawnProtocolProcess({
      command,
      args,
      cwd: userInfo().homedir,
      env: {
        HOME: userInfo().homedir,
        PATH: process.env.PATH,
        PYTHONDONTWRITEBYTECODE: '1',
        HERMES_ACP_SKIP_CONFIGURED_MCP: '1',
        NO_OPEN_BROWSER: '1',
        ...(temporary ? { TMPDIR: join(temporary, 'profile') } : {}),
        ...config.nativeAcp.environment
      }
    });
    owner.child.stderr.resume();
    const ended = new Promise<{ code: number; signal: null }>((resolve) => {
      owner.child.once('error', () => resolve({ code: 1, signal: null }));
      owner.child.once('close', (code) => resolve({ code: code ?? 1, signal: null }));
    });
    const transport = new DesktopAgentRpc(
      { stdin: owner.child.stdin, stdout: owner.child.stdout, wait: () => ended },
      true,
      (method) =>
        method === 'session/request_permission' ? { outcome: { outcome: 'cancelled' } } : undefined
    );
    return {
      notifications: transport.notifications,
      request: async (method, params) => record(await transport.request(method, params, 30_000)),
      close: async () => {
        transport.fail();
        try {
          if (!(await owner.close()).released)
            throw new Error('external_agent_cleanup_unconfirmed');
        } finally {
          if (temporary) await rm(temporary, { recursive: true, force: true });
        }
      }
    };
  }

  async history(ref: string): Promise<NativeAgentHistory> {
    if (this.closed) throw new Error('native_catalog_plugin_closed');
    const source = (await this.read()).sessions.find((row) => row.externalRef === ref);
    if (!source?.projectPath) throw new Error('native_session_not_found');
    const rpc = await this.client(source.projectPath);
    if (this.closed) {
      await rpc.close();
      throw new Error('native_catalog_plugin_closed');
    }
    this.clients.add(rpc);
    const history = new NativeHistoryCollector();
    try {
      const init = await rpc.request('initialize', {
        protocolVersion: 1,
        clientInfo: { name: 'KeeCo', version: '1' },
        clientCapabilities: {}
      });
      if (
        init.protocolVersion !== 1 ||
        record(init.agentCapabilities).loadSession !== true ||
        !rpc.notifications
      )
        return { state: 'unsupported', messages: [], truncated: false };
      await authenticateNativeAcp(this.provider, init, rpc.request.bind(rpc));
      rpc.notifications.add((method, params) => {
        if (method === 'session/update' && params.sessionId === ref)
          history.acp(record(params.update));
      });
      await rpc.request('session/load', {
        sessionId: ref,
        cwd: source.projectPath,
        mcpServers: []
      });
      return history.result();
    } finally {
      this.clients.delete(rpc);
      await rpc.close();
    }
  }
  async authentication(): Promise<'signed-in' | 'signed-out' | 'error'> {
    if (this.closed || this.provider !== 'cursor') return 'error';
    let rpc: CatalogClient | undefined;
    try {
      rpc = await this.client();
      if (this.closed) throw new Error('native_catalog_plugin_closed');
      this.clients.add(rpc);
      const init = await rpc.request('initialize', { protocolVersion: 1, clientCapabilities: {} });
      if (init.protocolVersion !== 1) return 'error';
      await authenticateNativeAcp(this.provider, init, rpc.request.bind(rpc));
      return 'signed-in';
    } catch (error) {
      return [-32602, -32000].includes(Number(record(error).protocolCode)) ? 'signed-out' : 'error';
    } finally {
      if (rpc) {
        this.clients.delete(rpc);
        await rpc.close();
      }
    }
  }
  async read(): Promise<ExternalAgentLibrary> {
    if (this.closed) throw new Error('native_catalog_plugin_closed');
    const result: ExternalAgentLibrary = {
      provider: this.provider,
      state: 'unavailable',
      source: 'native-protocol',
      readOnly: true,
      canResume: false,
      truncated: false,
      projects: [],
      sessions: []
    };
    let rpc: CatalogClient | undefined;
    try {
      rpc = await this.client();
      if (this.closed) throw new Error('native_catalog_plugin_closed');
      this.clients.add(rpc);
      const init = await rpc.request('initialize', {
        protocolVersion: 1,
        clientInfo: { name: 'KeeCo', version: '1' },
        clientCapabilities: {}
      });
      if (init.protocolVersion !== 1) return { ...result, state: 'unsupported' };
      const capabilities = object(init.agentCapabilities ?? {});
      if (!object(capabilities.sessionCapabilities ?? {}).list)
        return { ...result, state: 'unsupported' };
      await authenticateNativeAcp(this.provider, init, rpc.request.bind(rpc));
      const seen = new Set<string>();
      const paths = new Set<string>();
      const references = new Set<string>();
      let cursor = '';
      do {
        const page = await rpc.request('session/list', cursor ? { cursor } : {});
        if (!Array.isArray(page.sessions)) throw new Error('native_catalog_invalid_response');
        for (const raw of page.sessions.slice(0, 500 - result.sessions.length)) {
          const row = object(raw);
          // Opaque protocol references must be preserved exactly, never sanitized into another ID.
          if (
            typeof row.sessionId !== 'string' ||
            !row.sessionId ||
            row.sessionId.length > 4096 ||
            references.has(row.sessionId)
          )
            continue;
          references.add(row.sessionId);
          const path =
            typeof row.cwd === 'string' &&
            row.cwd.length <= 4096 &&
            isAbsolute(row.cwd) &&
            ![...row.cwd].some((c) => c.charCodeAt(0) < 32)
              ? row.cwd
              : null;
          if (path) paths.add(path);
          const title =
            typeof row.title === 'string'
              ? [...row.title.slice(0, 300)].map((c) => (c.charCodeAt(0) < 32 ? ' ' : c)).join('')
              : '未命名会话';
          // Hermes currently serializes its epoch timestamp as a string; ACP's
          // usual representation is RFC3339. Keep this compatibility explicit.
          const epoch =
            this.provider === 'hermes-agent' &&
            typeof row.updatedAt === 'string' &&
            /^\d+(?:\.\d+)?$/.test(row.updatedAt)
              ? Number(row.updatedAt)
              : NaN;
          const date = Number.isFinite(epoch)
            ? epoch * (epoch < 100_000_000_000 ? 1000 : 1)
            : typeof row.updatedAt === 'string'
              ? Date.parse(row.updatedAt)
              : NaN;
          result.sessions.push({
            externalRef: row.sessionId,
            title: title.trim() || '未命名会话',
            projectPath: path,
            updatedAt:
              Number.isFinite(date) && Math.abs(date) <= 8.64e15
                ? new Date(date).toISOString()
                : null
          });
        }
        if (page.nextCursor != null && typeof page.nextCursor !== 'string')
          throw new Error('native_catalog_invalid_cursor');
        cursor = typeof page.nextCursor === 'string' ? page.nextCursor : '';
        if (cursor && seen.has(cursor)) throw new Error('native_catalog_repeated_cursor');
        if (cursor) seen.add(cursor);
      } while (cursor && result.sessions.length < 500 && seen.size < 20);
      return {
        ...result,
        state: 'ready',
        truncated: !!cursor,
        projects: [...paths].map((path) => ({ path, name: basename(path) || path })),
        protocol: {
          name: 'acp',
          version: '1',
          verifiedMethods: [
            'initialize',
            ...(this.provider === 'cursor' ? ['authenticate'] : []),
            'session/list'
          ]
        }
      };
    } catch (error) {
      return {
        ...result,
        sessions: [],
        projects: [],
        state:
          error instanceof Error && error.message === 'native_catalog_not_found'
            ? 'not-found'
            : 'unavailable'
      };
    } finally {
      if (rpc) {
        this.clients.delete(rpc);
        await rpc.close();
      }
    }
  }
}
