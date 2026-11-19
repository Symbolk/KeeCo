import { createServer } from 'node:http';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { fileURLToPath } from 'node:url';
import { createMcpHandler } from '@modelcontextprotocol/server';
import {
  McpClientRuntime,
  InMemoryMcpIntentStore,
  type ApprovedMcpConnection,
  type InvocationContext,
  type McpRuntimeDeps,
  type McpProcessHost
} from '@keeco/protocol-mcp';
// This fixture is first-party and intentionally does not attest production isolation.
// @ts-expect-error maintained JavaScript fixture
import { fixtureServer } from './server.mjs';
export const invocation: InvocationContext = {
  runId: 'run',
  callId: 'call',
  attemptId: 'attempt',
  generation: 1,
  bindingDigest: 'bound',
  principal: {
    tenantId: 'tenant',
    workspaceId: 'workspace',
    subjectId: 'user',
    subjectKind: 'user',
    source: 'trusted-local'
  },
  modelIdentifier: null,
  modelCatalogId: null,
  modelSemanticDigest: null,
  agentReleaseId: 'release',
  tool: {
    capability: 'mcp.fixture',
    capabilityVersion: '1',
    plugin: {
      installationId: 'install',
      installationControlVersion: 1,
      packageKey: 'fixture',
      packageVersion: '1',
      packageDigest: 'digest'
    },
    operations: ['call']
  }
};
export const connection = (url: string): ApprovedMcpConnection => ({
  id: 'connection',
  revision: 'r1',
  installationId: 'install',
  credentialRef: null,
  transport: { kind: 'http', url, addresses: ['127.0.0.1'], allowPrivateNetwork: true }
});
export function runtime(descriptor: ApprovedMcpConnection, extra: Partial<McpRuntimeDeps> = {}) {
  return new McpClientRuntime({
    authority: { authorize: async () => descriptor },
    credentials: { resolve: async () => ({ headers: {}, sensitiveValues: [] }) },
    store: new InMemoryMcpIntentStore(),
    ...extra
  });
}
export async function httpFixture(catalog = 'normal', legacyOnly = false) {
  const wire: {
    headers: Record<string, string | string[] | undefined>;
    body: Record<string, unknown>;
  }[] = [];
  const calls: unknown[] = [];
  const handler = createMcpHandler(
    (ctx) => fixtureServer((request: unknown) => calls.push(request), ctx.era, catalog),
    { keepAliveMs: 0 }
  );
  const server = createServer(async (req, res) => {
    try {
      const chunks = [];
      for await (const chunk of req) chunks.push(chunk);
      const body = Buffer.concat(chunks).toString();
      if (body) wire.push({ headers: req.headers, body: JSON.parse(body) });
      if (legacyOnly && body && JSON.parse(body).method === 'server/discover') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(
          JSON.stringify({
            jsonrpc: '2.0',
            id: JSON.parse(body).id,
            error: { code: -32601, message: 'Method not found' }
          })
        );
        return;
      }
      const headers = new Headers();
      for (const [key, value] of Object.entries(req.headers))
        if (value !== undefined) headers.set(key, Array.isArray(value) ? value.join(',') : value);
      const controller = new AbortController();
      res.once('close', () => controller.abort());
      const request = new Request(`http://127.0.0.1${req.url}`, {
        method: req.method!,
        headers,
        ...(body ? { body } : {}),
        signal: controller.signal
      });
      const response = await handler.fetch(request);
      res.writeHead(response.status, Object.fromEntries(response.headers));
      if (response.body)
        for await (const chunk of response.body) if (!res.write(chunk)) await once(res, 'drain');
      res.end();
    } catch {
      if (!res.destroyed) res.destroy();
    }
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('No listening port');
  return {
    url: `http://127.0.0.1:${address.port}/mcp`,
    wire,
    calls,
    close: async () => {
      await handler.close();
      server.closeAllConnections();
      await new Promise<void>((resolve, reject) =>
        server.close((err) => (err ? reject(err) : resolve()))
      );
    }
  };
}
export function childHost(mode = 'stdio') {
  let spawned = 0;
  let exited = 0;
  const wire: Record<string, unknown>[] = [];
  const host: McpProcessHost = {
    open: async () => {
      spawned++;
      const child = spawn(
        process.execPath,
        [fileURLToPath(new URL('./server.mjs', import.meta.url)), mode],
        { env: {}, stdio: 'pipe' }
      );
      const write = child.stdin.write.bind(child.stdin);
      child.stdin.write = ((...args: Parameters<typeof child.stdin.write>) => {
        const raw = args[0];
        if (typeof raw === 'string') wire.push(JSON.parse(raw));
        return write(...args);
      }) as typeof child.stdin.write;
      const done = new Promise<void>((resolve, reject) => {
        child.once('error', reject);
        child.once('close', () => {
          exited++;
          resolve();
        });
      });
      let closing: Promise<void> | undefined;
      return {
        stdin: child.stdin,
        stdout: child.stdout,
        stderr: child.stderr,
        exited: done,
        close: () =>
          (closing ??= (async () => {
            child.kill('SIGKILL');
            child.stdin.destroy();
            child.stdout.destroy();
            child.stderr.destroy();
            await done;
          })())
      };
    }
  };
  return {
    host,
    wire,
    get spawned() {
      return spawned;
    },
    get exited() {
      return exited;
    }
  };
}
