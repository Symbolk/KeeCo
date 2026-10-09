import './retired-shared-live-acceptance.mjs';

// Live acceptance for the production standard-plugin + installed-MCP chain.
//
// Starts an official SDK Streamable HTTP peer on loopback, creates an isolated
// personal test tenant, imports and installs a real Agent Plugins package,
// approves its endpoint, activates it (which performs initialize + tools/list),
// then disables and revokes it so no live resource is left behind.
//
//   node scripts/acceptance/standard-mcp-live.mjs \
//     --url http://127.0.0.1:4310

import { Buffer } from 'node:buffer';
import { randomBytes, randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { setTimeout as delay } from 'node:timers/promises';
import { createMcpHandler, Server } from '@modelcontextprotocol/server';

const { AbortController, Headers, Request } = globalThis;
const httpFetch = globalThis.fetch;

const PLUGIN_SCHEMA = 'https://agent-plugins.org/schemas/1.0.0/plugin.schema.json';
const MCP_SCHEMA = 'https://agent-plugins.org/schemas/1.0.0/mcp.schema.json';

const args = process.argv.slice(2);
const flag = (name, fallback) => {
  const index = args.indexOf(`--${name}`);
  return index >= 0 && args[index + 1] ? args[index + 1] : fallback;
};
const baseUrl = flag('url', 'http://127.0.0.1:4310').replace(/\/$/, '');
const holdMs = Number.parseInt(flag('hold-ms', '0'), 10);
const suppliedEmail = flag('email', '');
const suppliedPassword = flag('password', '');
if (!Number.isSafeInteger(holdMs) || holdMs < 0 || holdMs > 300_000) {
  throw new Error('--hold-ms must be an integer between 0 and 300000');
}
if (Boolean(suppliedEmail) !== Boolean(suppliedPassword)) {
  throw new Error('--email and --password must be supplied together');
}
const runKey = randomUUID().slice(0, 8);

function createProbeServer(peer) {
  const server = new Server(
    { name: 'keeco-standard-mcp-live', version: '1.0.0' },
    { capabilities: { tools: {} } }
  );
  server.setRequestHandler('tools/list', async () => {
    peer.lists += 1;
    return {
      tools: [
        {
          name: 'probe',
          description: 'Return a deterministic live-acceptance result.',
          inputSchema: { type: 'object', properties: {}, additionalProperties: false }
        }
      ]
    };
  });
  server.setRequestHandler('tools/call', async () => ({
    content: [{ type: 'text', text: 'standard-mcp-live-ok' }]
  }));
  return server;
}

async function startPeer() {
  const peer = { lists: 0, url: '', close: async () => undefined };
  const handler = createMcpHandler(() => createProbeServer(peer), { keepAliveMs: 0 });
  const server = createServer(async (request, response) => {
    try {
      const chunks = [];
      for await (const chunk of request) chunks.push(chunk);
      const body = Buffer.concat(chunks).toString();
      const headers = new Headers();
      for (const [key, value] of Object.entries(request.headers)) {
        if (value !== undefined) headers.set(key, Array.isArray(value) ? value.join(',') : value);
      }
      const controller = new AbortController();
      response.once('close', () => controller.abort());
      const result = await handler.fetch(
        new Request(`http://127.0.0.1${request.url}`, {
          method: request.method,
          headers,
          ...(body ? { body } : {}),
          signal: controller.signal
        })
      );
      response.writeHead(result.status, Object.fromEntries(result.headers));
      if (result.body) {
        for await (const chunk of result.body) {
          if (!response.write(chunk)) await once(response, 'drain');
        }
      }
      response.end();
    } catch {
      if (!response.destroyed) response.destroy();
    }
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('Loopback MCP peer did not bind');
  peer.url = `http://127.0.0.1:${address.port}/mcp`;
  peer.close = async () => {
    await handler.close();
    server.closeAllConnections();
    await new Promise((resolve, reject) =>
      server.close((error) => (error ? reject(error) : resolve()))
    );
  };
  return peer;
}

async function request(path, { method = 'GET', cookie = '', body } = {}) {
  const response = await httpFetch(`${baseUrl}${path}`, {
    method,
    headers: {
      ...(cookie ? { cookie } : {}),
      ...(body === undefined ? {} : { 'content-type': 'application/json' })
    },
    body: body === undefined ? undefined : JSON.stringify(body)
  });
  const payload = await response.json().catch(() => null);
  return { response, payload };
}

function expectStatus(label, result, expected) {
  if (result.response.status !== expected) {
    const code = result.payload?.error?.code ?? result.payload?.code ?? 'unknown';
    const message = result.payload?.error?.message ?? result.payload?.error ?? 'no message';
    throw new Error(
      `${label}: expected ${expected}, received ${result.response.status} (${code}: ${message})`
    );
  }
  return result.payload;
}

const peer = await startPeer();
try {
  const email = suppliedEmail || `standard-mcp-live-${runKey}@keeco.local`;
  const password = suppliedPassword || `live-${randomBytes(18).toString('base64url')}`;
  let authenticated = suppliedEmail
    ? await request('/api/v1/auth/login', { method: 'POST', body: { email, password } })
    : null;
  if (!authenticated || authenticated.response.status === 401) {
    authenticated = await request('/api/v1/auth/register', {
      method: 'POST',
      body: { email, password, displayName: 'Standard MCP Live Acceptance' }
    });
    expectStatus('register isolated tenant', authenticated, 201);
  } else {
    expectStatus('login isolated tenant', authenticated, 200);
  }
  const cookie = authenticated.response.headers.get('set-cookie')?.split(';')[0] ?? '';
  if (!cookie) throw new Error('authenticate isolated tenant: session cookie missing');

  const packageKey = `standard-mcp-live-${runKey}`;
  const pluginJson = JSON.stringify({
    $schema: PLUGIN_SCHEMA,
    name: packageKey,
    version: '1.0.0',
    description: 'KeeCo live installed-MCP acceptance package.'
  });
  const mcpJson = JSON.stringify({
    $schema: MCP_SCHEMA,
    mcpServers: { probe: { type: 'streamable-http', url: peer.url } }
  });
  const imported = await request('/api/v1/standard-plugins/imports', {
    method: 'POST',
    cookie,
    body: {
      idempotencyKey: `import-${runKey}`,
      files: [
        { path: 'plugin.json', contentBase64: Buffer.from(pluginJson).toString('base64') },
        { path: 'mcp.json', contentBase64: Buffer.from(mcpJson).toString('base64') }
      ]
    }
  });
  const importedBody = expectStatus('import package', imported, 200);
  if (importedBody.executable !== false || importedBody.revision?.components?.length !== 1) {
    throw new Error('import package: static admission result was not explicit or complete');
  }

  const installed = await request('/api/v1/standard-plugins/installations', {
    method: 'POST',
    cookie,
    body: {
      packageId: importedBody.revision.packageId,
      idempotencyKey: `install-${runKey}`
    }
  });
  const installation = expectStatus('install package', installed, 200);

  const approved = await request('/api/v1/mcp/approvals', {
    method: 'POST',
    cookie,
    body: {
      installationId: installation.id,
      componentId: 'mcp:probe',
      packageDigest: importedBody.revision.digest,
      expectedRevision: null,
      url: peer.url,
      addresses: ['127.0.0.1'],
      allowPrivateNetwork: true,
      tools: ['probe'],
      headers: {}
    }
  });
  const approval = expectStatus('approve MCP endpoint', approved, 201).data;

  const enabled = await request(
    `/api/v1/standard-plugins/installations/${installation.id}/enable`,
    {
      method: 'POST',
      cookie,
      body: { expectedControlVersion: installation.controlVersion }
    }
  );
  const active = expectStatus('enable package', enabled, 200);
  if (active.observedState !== 'active' || peer.lists < 1) {
    throw new Error('enable package: MCP handshake and tool discovery did not complete');
  }

  const catalog = await request('/api/self/v1/plugins', { cookie });
  const catalogBody = expectStatus('read agent plugin catalog', catalog, 200);
  const projected = catalogBody.data?.find(
    (item) => item.installationHandle === installation.id && item.componentKey === 'mcp:probe'
  );
  if (!projected || projected.protocol !== 'mcp' || projected.operations?.join(',') !== 'probe') {
    throw new Error('read agent plugin catalog: active MCP binding was not projected exactly');
  }
  if (holdMs > 0) {
    console.log(JSON.stringify({ ready: true, packageKey, holdMs }));
    await delay(holdMs);
  }

  const disabled = await request(
    `/api/v1/standard-plugins/installations/${installation.id}/disable`,
    {
      method: 'POST',
      cookie,
      body: { expectedControlVersion: active.controlVersion }
    }
  );
  const inactive = expectStatus('disable package', disabled, 200);
  if (inactive.observedState !== 'installed_disabled') {
    throw new Error('disable package: resource release was not confirmed');
  }

  const approvalRevoked = await request('/api/v1/mcp/approvals/revoke', {
    method: 'POST',
    cookie,
    body: {
      installationId: installation.id,
      componentId: 'mcp:probe',
      packageDigest: importedBody.revision.digest,
      expectedRevision: approval.revision
    }
  });
  expectStatus('revoke MCP approval', approvalRevoked, 200);

  const revoked = await request(
    `/api/v1/standard-plugins/installations/${installation.id}/revoke`,
    {
      method: 'POST',
      cookie,
      body: {
        expectedControlVersion: inactive.controlVersion,
        reason: 'live acceptance completed'
      }
    }
  );
  const tombstoned = expectStatus('revoke installation', revoked, 200);
  if (tombstoned.observedState !== 'tombstoned') {
    throw new Error('revoke installation: tombstone was not persisted');
  }

  console.log(
    JSON.stringify({
      ok: true,
      packageKey,
      mcpToolLists: peer.lists,
      catalogProjection: 'verified',
      finalInstallationState: tombstoned.observedState,
      approvalStatus: 'revoked'
    })
  );
} finally {
  await peer.close();
}
