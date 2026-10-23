// Isolated browser acceptance for the unchanged client and a published Agent.
// Uses .local/test-database.yaml ONLY, a random schema, loopback model/MCP peers,
// and port 4311. SIGINT/SIGTERM closes owners and drops only that random schema.

import { Buffer } from 'node:buffer';
import { randomBytes } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { resolve } from 'node:path';
import { createMcpHandler, Server } from '@modelcontextprotocol/server';
import { configSchema, loadConfig } from '@keeco/config';
import { createPool, migrate } from '@keeco/storage';
import { buildApp } from '../../apps/api/dist/app.js';

const pluginSchema = 'https://agent-plugins.org/schemas/1.0.0/plugin.schema.json';
const mcpSchema = 'https://agent-plugins.org/schemas/1.0.0/mcp.schema.json';
const port = 4311;
const { AbortController, Headers, Request } = globalThis;

async function startModel() {
  const requests = [];
  const server = createServer(async (request, response) => {
    try {
      if (request.method !== 'POST' || request.url !== '/v1/chat/completions') {
        response.writeHead(404, { 'content-type': 'application/json' });
        response.end(JSON.stringify({ error: 'fixture supports chat completions only' }));
        return;
      }
      const chunks = [];
      for await (const chunk of request) chunks.push(Buffer.from(chunk));
      const body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
      requests.push(body);
      const tools = body.tools ?? [];
      const toolReply = body.messages?.find((message) => message.role === 'tool');
      const message = toolReply?.content?.includes('browser-mcp-ok')
        ? { role: 'assistant', content: 'MCP browser round trip complete.' }
        : tools.length > 0 && !toolReply
          ? {
              role: 'assistant',
              content: null,
              tool_calls: [
                {
                  id: 'call_browser_probe',
                  type: 'function',
                  function: {
                    name: tools[0].function.name,
                    arguments: JSON.stringify({ operation: 'probe', arguments: {} })
                  }
                }
              ]
            }
          : toolReply
            ? { role: 'assistant', content: 'MCP browser round trip failed.' }
            : { role: 'assistant', content: 'Fixture model ready.' };
      response.writeHead(200, { 'content-type': 'application/json' });
      response.end(
        JSON.stringify({
          choices: [{ message, finish_reason: message.tool_calls ? 'tool_calls' : 'stop' }],
          usage: { prompt_tokens: 3, completion_tokens: 2, total_tokens: 5 }
        })
      );
    } catch {
      response.writeHead(400, { 'content-type': 'application/json' });
      response.end(JSON.stringify({ error: 'invalid fixture chat request' }));
    }
  });
  await new Promise((done) => server.listen(0, '127.0.0.1', done));
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('Model fixture did not bind');
  return {
    baseUrl: `http://127.0.0.1:${address.port}/v1`,
    requests,
    close: async () => {
      server.closeAllConnections();
      await new Promise((done) => server.close(() => done()));
    }
  };
}

async function startPeer() {
  const calls = [];
  const handler = createMcpHandler(
    () => {
      const server = new Server(
        { name: 'keeco-browser-acceptance', version: '1.0.0' },
        { capabilities: { tools: {} } }
      );
      server.setRequestHandler('tools/list', async () => ({
        tools: [
          {
            name: 'probe',
            description: 'Return the browser acceptance marker.',
            inputSchema: { type: 'object', properties: {}, additionalProperties: false }
          }
        ]
      }));
      server.setRequestHandler('tools/call', async (request) => {
        calls.push(request.params);
        return { content: [{ type: 'text', text: 'browser-mcp-ok' }] };
      });
      return server;
    },
    { keepAliveMs: 0 }
  );
  const http = createServer(async (request, response) => {
    try {
      const chunks = [];
      for await (const chunk of request) chunks.push(Buffer.from(chunk));
      const headers = new Headers();
      for (const [key, value] of Object.entries(request.headers))
        if (value !== undefined) headers.set(key, Array.isArray(value) ? value.join(',') : value);
      const controller = new AbortController();
      response.once('close', () => controller.abort());
      const result = await handler.fetch(
        new Request(`http://127.0.0.1${request.url}`, {
          method: request.method,
          headers,
          ...(chunks.length ? { body: Buffer.concat(chunks) } : {}),
          signal: controller.signal
        })
      );
      response.writeHead(result.status, Object.fromEntries(result.headers));
      if (result.body) for await (const chunk of result.body) response.write(chunk);
      response.end();
    } catch {
      if (!response.destroyed) response.destroy();
    }
  });
  await new Promise((done) => http.listen(0, '127.0.0.1', done));
  const address = http.address();
  if (!address || typeof address === 'string') throw new Error('MCP fixture did not bind');
  return {
    url: `http://127.0.0.1:${address.port}/mcp`,
    calls,
    close: async () => {
      await handler.close();
      http.closeAllConnections();
      await new Promise((done) => http.close(() => done()));
    }
  };
}

async function main() {
  const loaded = await loadConfig(resolve('.local/test-database.yaml'));
  if (!loaded.database) throw new Error('Dedicated test database is required');
  const schema = `browser_agent_mcp_${randomBytes(8).toString('hex')}`;
  const database = { ...loaded.database, schema };
  const pool = createPool(database, () => undefined);
  const artifactDir = mkdtempSync(resolve(tmpdir(), 'keeco-browser-agent-mcp-'));
  let app;
  let model;
  let peer;
  try {
    await migrate(pool, resolve('migrations'), schema);
    model = await startModel();
    peer = await startPeer();
    const config = configSchema.parse({
      ...loaded,
      database,
      server: { host: '127.0.0.1', port },
      // Cookies ignore TCP ports. Isolate this disposable account from 4310.
      identity: { ...loaded.identity, cookieName: `keeco_${schema}` },
      artifacts: { directory: artifactDir },
      secrets: { masterKey: 'AQIDBAUGBwgJCgsMDQ4PEBESExQVFhcYGRobHB0eHyA=' },
      logging: { level: 'silent' }
    });
    app = (await buildApp(config)).app;
    await app.listen({ host: '127.0.0.1', port });
    const call = async (method, url, cookie, payload) => {
      const result = await app.inject({
        method,
        url,
        headers: cookie ? { cookie } : {},
        ...(payload === undefined ? {} : { payload })
      });
      if (result.statusCode >= 300)
        throw new Error(`${method} ${url}: ${result.statusCode} ${result.body}`);
      return { body: result.json(), headers: result.headers };
    };
    const email = 'browser-mcp-acceptance@example.test';
    const password = 'browser-mcp-acceptance-123';
    const registration = await call('POST', '/api/v1/auth/register', '', { email, password });
    const rawCookie = registration.headers['set-cookie'];
    const cookie = (Array.isArray(rawCookie) ? rawCookie[0] : rawCookie)?.split(';')[0];
    if (!cookie) throw new Error('Registration did not create a session');
    const imported = (
      await call('POST', '/api/v1/standard-plugins/imports', cookie, {
        idempotencyKey: 'browser-mcp-import',
        files: [
          {
            path: 'plugin.json',
            contentBase64: Buffer.from(
              JSON.stringify({ $schema: pluginSchema, name: 'browser-mcp-probe', version: '1.0.0' })
            ).toString('base64')
          },
          {
            path: 'mcp.json',
            contentBase64: Buffer.from(
              JSON.stringify({
                $schema: mcpSchema,
                mcpServers: { remote: { type: 'streamable-http', url: peer.url } }
              })
            ).toString('base64')
          }
        ]
      })
    ).body;
    const installation = (
      await call('POST', '/api/v1/standard-plugins/installations', cookie, {
        packageId: imported.revision.packageId,
        idempotencyKey: 'browser-mcp-install'
      })
    ).body;
    await call('POST', '/api/v1/mcp/approvals', cookie, {
      installationId: installation.id,
      componentId: 'mcp:remote',
      packageDigest: imported.revision.digest,
      expectedRevision: null,
      url: peer.url,
      addresses: ['127.0.0.1'],
      allowPrivateNetwork: true,
      tools: ['probe'],
      headers: {}
    });
    await call('POST', `/api/v1/standard-plugins/installations/${installation.id}/enable`, cookie, {
      expectedControlVersion: installation.controlVersion
    });
    const plugin = (await call('GET', '/api/self/v1/plugins', cookie)).body.data[0];
    if (!plugin || !plugin.operations.includes('probe'))
      throw new Error('Enabled MCP plugin was not projected');
    const provider = (
      await call('POST', '/api/v1/model-providers?scope=own', cookie, {
        providerKey: 'browser-model',
        name: 'Browser model fixture',
        baseUrl: model.baseUrl,
        apiKey: 'fixture-model-secret'
      })
    ).body.data;
    const catalogModel = (
      await call('POST', '/api/v1/models?scope=own', cookie, {
        providerId: provider.id,
        modelId: 'browser-model',
        upstreamModelId: 'browser-model-upstream',
        name: { zh: 'Browser model fixture' },
        protocolCapabilities: {
          'openai.chat': {
            parameterProfile: {
              revision: 'browser-fixture-1',
              controls: [
                {
                  id: 'reasoning.effort',
                  label: 'Reasoning',
                  widget: 'select',
                  default: 'medium',
                  options: ['low', 'medium', 'high'].map((value) => ({ value, label: value })),
                  bindings: [{ target: 'body', path: 'reasoning_effort' }]
                },
                {
                  id: 'execution.speed',
                  label: 'Speed',
                  widget: 'select',
                  default: 'balanced',
                  options: ['fast', 'balanced', 'stable'].map((value) => ({ value, label: value })),
                  bindings: [
                    {
                      target: 'body',
                      path: 'service_tier',
                      values: { fast: 'priority', balanced: 'auto', stable: 'default' }
                    }
                  ]
                }
              ]
            }
          }
        }
      })
    ).body.data;
    const modelRevision = (
      await call('POST', `/api/v1/models/${catalogModel.id}/publication-revisions`, cookie, {})
    ).body;
    const agent = (
      await call('POST', '/api/v1/agents', cookie, {
        name: 'BrowserMCPAgent',
        spec: {
          apiVersion: 'agent.tlaic.io/v1alpha1',
          kind: 'Agent',
          metadata: { key: 'browser-mcp-agent', name: 'BrowserMCPAgent' },
          instructions: { system: 'Use the probe tool before answering.' },
          executionRequirements: {
            networkPolicy: 'isolated',
            deploymentTarget: 'platform',
            sandboxProvider: ''
          },
          dependencyRequirements: [
            { id: 'chat', kind: 'model', revisionDigest: modelRevision.revisionDigest },
            {
              id: plugin.pluginKey,
              kind: 'plugin',
              revisionDigest: plugin.definitionRevisionDigest
            }
          ],
          pluginBindings: [
            { id: 'binding-probe', pluginDependencyId: plugin.pluginKey, operations: ['probe'] }
          ],
          graph: { nodes: [], controlEdges: [] },
          triggerContract: { triggers: [{ id: 'chat', kind: 'conversation' }] }
        }
      })
    ).body;
    const construction = (
      await call('POST', `/api/v1/agents/construction-runs?agentId=${agent.id}`, cookie, {
        expectedDraftVersion: 1,
        idempotencyKey: 'browser-agent-build',
        source: { kind: 'native', version: 'native/v1', native: {} }
      })
    ).body;
    const candidateId = construction.candidateId;
    await call(
      'POST',
      `/api/v1/agents/candidates/plugin-resolutions?agentId=${agent.id}&candidateId=${candidateId}`,
      cookie,
      {
        selections: [
          {
            bindingId: 'binding-probe',
            package: {
              installationHandle: plugin.installationHandle,
              projectionDigest: plugin.projectionDigest,
              componentKey: plugin.componentKey,
              definitionRevisionDigest: plugin.definitionRevisionDigest
            }
          }
        ]
      }
    );
    const candidateUrl = `/api/v1/agents/candidates`;
    const validations = (
      await call(
        'POST',
        `${candidateUrl}/validations?agentId=${agent.id}&candidateId=${candidateId}`,
        cookie,
        {}
      )
    ).body;
    if (!validations.every((row) => row.result === 'passed'))
      throw new Error('Native candidate validation failed');
    const admission = (
      await call(
        'POST',
        `${candidateUrl}/admission-decisions?agentId=${agent.id}&candidateId=${candidateId}`,
        cookie,
        {}
      )
    ).body;
    const release = (
      await call('POST', `/api/v1/agents/releases?agentId=${agent.id}`, cookie, {
        revisionId: admission.revision.id,
        channel: 'stable'
      })
    ).body;
    await call('POST', '/api/v1/agent-installations', cookie, {
      agentId: agent.id,
      releaseId: release.id
    });
    await call(
      'POST',
      `${candidateUrl}/configuration-resolution?agentId=${agent.id}&candidateId=${candidateId}`,
      cookie,
      {}
    );
    console.log(
      JSON.stringify({
        ready: true,
        url: `http://127.0.0.1:${port}/`,
        schema,
        email,
        password,
        agentId: agent.id,
        pluginKey: plugin.pluginKey
      })
    );
    await new Promise((done) => {
      process.once('SIGINT', done);
      process.once('SIGTERM', done);
    });
    console.log(
      JSON.stringify({
        stopping: true,
        modelRequests: model.requests.length,
        mcpCalls: peer.calls.length
      })
    );
  } finally {
    await app?.close();
    await peer?.close();
    await model?.close();
    await pool.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
    await pool.end();
    rmSync(artifactDir, { recursive: true, force: true });
  }
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : 'Browser acceptance failed');
  process.exitCode = 1;
});
