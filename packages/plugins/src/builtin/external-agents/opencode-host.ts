import { randomBytes } from 'node:crypto';
import { createServer } from 'node:net';
import {
  IsolatedStdioHost,
  STDIO_PROFILE_ID,
  STDIO_PROFILE_VERSION,
  type OwnedStdioProcess
} from '@keeco/agent-runtime';
import {
  acpChildOfIsolatedProcess,
  assertOsIsolationCapable,
  type AcpAgentHostPort
} from '@keeco/protocol-acp';

export interface OpenCodeHost {
  host: AcpAgentHostPort;
  verify(): Promise<void>;
  close(): Promise<void>;
}
export interface OpenCodeHostInput {
  executable: string;
  executableSha256: string;
  home: string;
  cwd: string;
  model: string;
  apiCredentials?: { apiKey: string; baseUrl: string };
  writable: boolean;
  egressHosts: readonly string[];
  signal: AbortSignal;
}
export type OpenCodeHostFactory = (input: OpenCodeHostInput) => Promise<OpenCodeHost>;

/** OpenCode ACP's internal HTTP service gets one host-selected loopback port,
 * a fresh password and no access to unrelated local services. */
export const createOpenCodeHost: OpenCodeHostFactory = async (input) => {
  input.signal.throwIfAborted();
  const isolated = new IsolatedStdioHost();
  assertOsIsolationCapable(isolated.capabilities);
  const lease = createServer();
  const port = await new Promise<number>((resolve, reject) => {
    lease.once('error', reject);
    lease.listen(0, '127.0.0.1', () => {
      const address = lease.address();
      if (!address || typeof address === 'string')
        reject(new Error('external_agent_port_unavailable'));
      else resolve(address.port);
    });
  });
  const password = randomBytes(32).toString('hex');
  const owned: OwnedStdioProcess[] = [];
  let closed = false;
  let spawned = false;
  let leaseClosed = false;
  const release = async () => {
    if (leaseClosed) return;
    leaseClosed = true;
    await new Promise<void>((resolve) => lease.close(() => resolve()));
  };
  const env = {
    ...(input.apiCredentials ? { KEECO_OPENCODE_API_KEY: input.apiCredentials.apiKey } : {}),
    XDG_CONFIG_HOME: `${input.home}/config`,
    XDG_DATA_HOME: `${input.home}/data`,
    XDG_CACHE_HOME: `${input.home}/cache`,
    XDG_STATE_HOME: `${input.home}/state`,
    OPENCODE_SERVER_USERNAME: 'keeco',
    OPENCODE_SERVER_PASSWORD: password,
    OPENCODE_DISABLE_AUTOUPDATE: 'true',
    OPENCODE_DISABLE_DEFAULT_PLUGINS: 'true',
    OPENCODE_DISABLE_PROJECT_CONFIG: 'true',
    OPENCODE_DISABLE_CLAUDE_CODE: 'true',
    OPENCODE_DISABLE_EXTERNAL_SKILLS: 'true',
    OPENCODE_DISABLE_MODELS_FETCH: 'true',
    OPENCODE_DISABLE_LSP_DOWNLOAD: 'true',
    OPENCODE_CONFIG_CONTENT: JSON.stringify({
      model: input.apiCredentials ? `keeco/${input.model}` : input.model,
      ...(input.apiCredentials
        ? {
            small_model: `keeco/${input.model}`,
            enabled_providers: ['keeco'],
            provider: {
              keeco: {
                npm: '@ai-sdk/openai-compatible',
                name: 'KeeCo configured service',
                options: {
                  baseURL: input.apiCredentials.baseUrl,
                  apiKey: '{env:KEECO_OPENCODE_API_KEY}'
                },
                models: { [input.model]: { name: input.model } }
              }
            }
          }
        : {}),
      autoupdate: false,
      share: 'disabled',
      plugin: [],
      mcp: {},
      lsp: false,
      formatter: false,
      permission: {
        '*': 'deny',
        read: 'allow',
        glob: 'allow',
        grep: 'allow',
        todowrite: 'allow',
        todoread: 'allow',
        edit: input.writable ? 'allow' : 'deny',
        external_directory: 'deny'
      }
    })
  };
  return {
    host: {
      isolation: 'os-isolated',
      async spawn({ principal, connectionId }) {
        if (closed || spawned) throw new Error('external_agent_host_unavailable');
        spawned = true;
        input.signal.throwIfAborted();
        // A competing bind fails closed; credentials are never reused across launches.
        await release();
        const process = await isolated.spawn({
          executable: input.executable,
          executableSha256: input.executableSha256,
          args: ['acp', '--pure', '--port', String(port), '--hostname', '127.0.0.1'],
          allowedEnv: env,
          principal: {
            tenantId: principal.tenantId,
            workspaceId: principal.workspaceId,
            subject: `user:${principal.id}`,
            connectionId
          },
          profile: {
            id: STDIO_PROFILE_ID,
            version: STDIO_PROFILE_VERSION,
            network: input.egressHosts.length ? { egressHosts: input.egressHosts } : 'none'
          },
          workspace: { root: input.cwd, extraWriteRoots: [input.home] },
          loopbackServicePorts: [port],
          signal: input.signal
        });
        owned.push(process);
        return acpChildOfIsolatedProcess(process);
      }
    },
    async verify() {
      const url = `http://127.0.0.1:${port}/session`;
      const signal = AbortSignal.any([input.signal, AbortSignal.timeout(3000)]);
      const anonymous = await fetch(url, { signal, redirect: 'error' });
      await anonymous.body?.cancel();
      if (anonymous.status !== 401) throw new Error('external_agent_internal_auth_required');
      const authenticated = await fetch(url, {
        signal,
        redirect: 'error',
        headers: { Authorization: `Basic ${Buffer.from(`keeco:${password}`).toString('base64')}` }
      });
      await authenticated.body?.cancel();
      if (authenticated.status !== 200) throw new Error('external_agent_internal_auth_failed');
    },
    async close() {
      closed = true;
      await release();
      await isolated.close();
      const results = await Promise.all(owned.map((process) => process.close()));
      if (results.some((result) => !result.released))
        throw Object.assign(new Error('external_agent_cleanup_unconfirmed'), {
          code: 'EXTERNAL_UNKNOWN'
        });
    }
  };
};
