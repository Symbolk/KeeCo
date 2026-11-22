import { expect, it } from 'vitest';
import { createServer } from 'node:http';
import { createServer as createSocketServer } from 'node:net';
import { mkdtemp, rm } from 'node:fs/promises';
import { join, resolve, dirname } from 'node:path';
import { tmpdir } from 'node:os';
import { randomBytes } from 'node:crypto';
import { configSchema } from '@keeco/config';
import { startPersonalLocal } from '../apps/api/src/local-entry.js';
import { Client } from '@modelcontextprotocol/client';
import { StdioClientTransport } from '@modelcontextprotocol/client/stdio';

/**
 * Opt-in bridge verification for the embedded AppWeave MCP edition (织语 MCP 版):
 * the one-click builtin install starts the supervised engine services (spawning
 * them from the operator-vouched tree when not already running), auto-approves
 * the stdio MCP connection (sealed APPWEAVE_REPO, legacy 2025-06-18 profile)
 * and a session run drives the real `appweave_status` tool against the live
 * engines. The children, MCP handshake, tool catalog and DSH projection are
 * real; the model HTTP endpoint below is a scripted fixture. This verifies
 * the bridge, not a real model's ability to generate an executable Skill.
 *
 * Preconditions (deliberately NOT arranged by this file):
 * - APPWEAVE_MCP_DIST=<absolute path to appweave-mcp/appweave-mcp/dist/mcp.js>
 *   (build with: pnpm install --ignore-workspace && pnpm build in that package;
 *   the four engine directories must also be installed for supervised start)
 * Skipped when APPWEAVE_MCP_DIST is unset, so `npm run check` never needs the
 * external project.
 */

it('keeps browser drivers, profiles and implicit ports with their originating conversation', async () => {
  const root = await mkdtemp(join(tmpdir(), 'keeco-appweave-conversations-'));
  const client = new Client({ name: 'session-fixture', version: '1' });
  const first = 'a'.repeat(64),
    second = 'b'.repeat(64);
  const call = (scope: string, name: string, args: Record<string, unknown> = {}) =>
    client.callTool({ name, arguments: args, _meta: { 'ac.cn.tlaic.keeco/conversation': scope } });
  try {
    await client.connect(
      new StdioClientTransport({
        command: process.execPath,
        cwd: root,
        args: [
          resolve('packages/plugins/dist/modules/appweave-mcp/host/adapter.js'),
          resolve('tests/fixtures/appweave-engines/browser-peer.mjs')
        ],
        env: { APPWEAVE_REPO: root }
      })
    );
    const launchA = await call(first, 'browser_launch');
    expect(JSON.stringify(launchA.content)).toContain(first);
    expect((await call(second, 'browser_list_pages')).isError).toBe(true);
    const launchB = await call(second, 'browser_launch');
    expect(JSON.stringify(launchB.content)).toContain(second);
    const pagesA = await call(first, 'browser_list_pages');
    const pagesB = await call(second, 'browser_list_pages');
    expect(pagesA.isError || pagesB.isError).toBeFalsy();
    expect(pagesA.content).not.toEqual(pagesB.content);
    expect((await call(first, 'browser_close')).isError).toBeFalsy();
    expect((await call(first, 'browser_list_pages')).isError).toBe(true);
    expect((await call(second, 'browser_list_pages')).content).toEqual(pagesB.content);
  } finally {
    await client.close();
    await rm(root, { recursive: true, force: true });
  }
});

const dist = process.env.APPWEAVE_MCP_DIST;
it.skipIf(!dist)(
  'keeps implicit browser calls on the launched random port and preserves explicit ports',
  async () => {
    const root = await mkdtemp(join(tmpdir(), 'keeco-appweave-browser-'));
    const client = new Client({ name: 'keeco-port-test', version: '1' });
    try {
      await client.connect(
        new StdioClientTransport({
          command: process.execPath,
          args: [
            resolve('packages/plugins/dist/modules/appweave-mcp/host/adapter.js'),
            resolve(dist!)
          ],
          cwd: root,
          env: { ...process.env, APPWEAVE_REPO: root } as Record<string, string>,
          stderr: 'pipe'
        })
      );
      const catalog = await client.listTools();
      expect(
        catalog.tools.find((tool) => tool.name === 'skill_execute')?.inputSchema.properties?.[
          'input'
        ]
      ).toMatchObject({ type: 'object' });
      const launched = await client.callTool({
        name: 'browser_launch',
        arguments: { port: 0, visible: false, startUrl: 'about:blank' }
      });
      expect(launched.isError).not.toBe(true);
      const pages = await client.callTool({ name: 'browser_list_pages', arguments: {} });
      expect(pages.isError).not.toBe(true);
      expect(JSON.stringify(pages)).toContain('about:blank');
      const unavailable = await client.callTool({
        name: 'browser_list_pages',
        arguments: { cdpPort: await unusedPort() }
      });
      expect(unavailable.isError).toBe(true);
    } finally {
      await client.callTool({ name: 'browser_close', arguments: {} }).catch(() => undefined);
      await client.close();
      await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
    }
  },
  90_000
);

async function unusedPort() {
  const listener = createSocketServer();
  await new Promise<void>((resolve) => listener.listen(0, '127.0.0.1', resolve));
  const port = (listener.address() as { port: number }).port;
  await new Promise<void>((resolve, reject) =>
    listener.close((error) => (error ? reject(error) : resolve()))
  );
  return port;
}
const EXPECTED_TOOLS = [
  'appweave_status',
  'list_layers',
  'browser_launch',
  'browser_close',
  'browser_list_pages',
  'browser_screenshot',
  'capture_page',
  'record_session',
  'page_navigate',
  'page_click',
  'page_fill',
  'page_wait',
  'db_browse',
  'db_probe',
  'db_probe_status',
  'db_schema',
  'db_profile',
  'db_samples',
  'layer_prepare',
  'layer_prompt',
  'layer_task_package',
  'layer_collect',
  'layer_fail',
  'skill_export',
  'workspace_files',
  'skill_execute'
];

it.skipIf(!dist)(
  'launches the real AppWeave stdio MCP server, projects its tools and executes one through a session',
  async () => {
    const repoRoot = resolve(dirname(resolve(dist!)), '..', '..');
    const root = await mkdtemp(join(tmpdir(), 'keeco-appweave-mcp-'));
    const key = randomBytes(32);
    const seen: unknown[] = [];
    // Minimal scripted OpenAI wire: the first turn calls the real
    // appweave_status tool; once its result is in the transcript the wire stops.
    const wire = createServer(async (request, response) => {
      const chunks: Buffer[] = [];
      for await (const chunk of request) chunks.push(Buffer.from(chunk));
      const body = JSON.parse(Buffer.concat(chunks).toString());
      seen.push(body);
      // The gateway adapts capability ids to provider-safe function names, so
      // match the tool by its unique description, not its wire name.
      const tool = (body.tools ?? []).find(
        (candidate: { function?: { description?: string } }) =>
          candidate.function?.description?.includes('四个后端服务') === true
      );
      const answered = (body.messages ?? []).some(
        (message: { tool_calls?: { function: { name: string } }[] }) =>
          message.tool_calls?.some((call) => call.function.name === tool?.function?.name)
      );
      const files = (body.tools ?? []).find(
        (candidate: { function?: { description?: string } }) =>
          candidate.function?.description?.includes('读取网站采集材料') === true
      );
      const filesAnswered = (body.messages ?? []).some(
        (message: { tool_calls?: { function: { name: string } }[] }) =>
          message.tool_calls?.some((call) => call.function.name === files?.function?.name)
      );
      const call =
        tool && !answered
          ? { name: tool.function.name, arguments: JSON.stringify({}) }
          : files && !filesAnswered
            ? {
                name: files.function.name,
                arguments: JSON.stringify({ action: 'list', path: 'outputs' })
              }
            : null;
      response.writeHead(200, { 'content-type': 'text/event-stream' });
      const delta = call
        ? {
            tool_calls: [
              {
                index: 0,
                id:
                  call.name === files?.function?.name
                    ? 'appweave-bridge-files'
                    : 'appweave-bridge-call',
                type: 'function',
                function: call
              }
            ]
          }
        : { content: '织语 MCP 桥接验证完成' };
      response.end(
        `data: ${JSON.stringify({ choices: [{ index: 0, delta, finish_reason: null }] })}\n\ndata: ${JSON.stringify({ choices: [{ index: 0, delta: {}, finish_reason: call ? 'tool_calls' : 'stop' }], usage: { prompt_tokens: 15, completion_tokens: 8, total_tokens: 23 } })}\n\ndata: [DONE]\n\n`
      );
    });
    await new Promise<void>((resolveListen) => wire.listen(0, '127.0.0.1', resolveListen));
    const wirePort = (wire.address() as { port: number }).port;
    // Reserve-then-release a port for the host (wirePort + 1 races the allocator).
    const socket = createServer();
    await new Promise<void>((resolveListen) => socket.listen(0, '127.0.0.1', resolveListen));
    const port = (socket.address() as { port: number }).port;
    await new Promise<void>((resolveClose) => socket.close(() => resolveClose()));
    const origin = `http://127.0.0.1:${port}`;
    const options = {
      admissionRuns: true,
      hostKey: {
        id: 'appweave-mcp-bridge',
        state: async () => 'available' as const,
        current: async () => ({ keyId: 'appweave-mcp-bridge', key }),
        historical: async () => null,
        close: async () => {}
      }
    };
    let host: Awaited<ReturnType<typeof startPersonalLocal>> | undefined;
    try {
      const config = configSchema.parse({
        server: { port },
        personal: { dataRoot: join(root, 'data'), admissionRuns: true },
        artifacts: { directory: join(root, 'attachments') },
        identity: {
          mode: 'local-default',
          localOrigin: origin,
          cookieName: `appweave_mcp_${randomBytes(6).toString('hex')}`
        },
        // The appweaveMcp section registers the stdio facade executable AND
        // attaches the engine supervisor, which must classify the four running
        // engines as ours and reuse them (host restarts never fight engines).
        appweaveMcp: {
          repoRoot,
          ports: {
            tracer: await unusedPort(),
            contextModel: await unusedPort(),
            tracerDb: await unusedPort(),
            orchestrator: await unusedPort()
          }
        },
        logging: { level: 'error' }
      });
      host = await startPersonalLocal(config, options);
      const boot = await host.owners.bootstrap({
        ip: '127.0.0.1',
        userAgent: 'appweave-mcp-bridge'
      });
      const headers = {
        host: `127.0.0.1:${port}`,
        origin,
        cookie: `${config.identity.cookieName}=${boot.token}`
      };
      const call = async (method: 'GET' | 'POST', url: string, payload?: object, status = 200) => {
        const result = await host!.app.inject({
          method,
          url,
          headers,
          ...(payload ? { payload } : {})
        });
        expect(result.statusCode, result.body).toBe(status);
        return result.json();
      };
      // Embedded one-click install: acquisition is skipped (config.repoRoot is
      // the operator-vouched tree), engines are probed (reused when ours),
      // the stdio approval with the sealed APPWEAVE_REPO and the legacy
      // 2025-06-18 profile is created on the user's behalf, and the
      // installation is driven to active.
      const installed = await call(
        'POST',
        '/api/v1/standard-plugins/builtins/appweave-mcp/install',
        {
          idempotencyKey: 'appweave-mcp-bridge-1'
        }
      );
      expect(installed, JSON.stringify(installed)).toMatchObject({
        // The response carries the pre-enable installation record; the live
        // truth is the server block: engines healthy, including the host workspace tools.
        server: {
          state: 'running',
          connection: { tools: EXPECTED_TOOLS.length }
        }
      });
      const engineStates = Object.values(installed.server.engines as Record<string, string>);
      expect(engineStates).toHaveLength(4);
      expect(engineStates.every((value) => value === 'healthy')).toBe(true);
      expect(JSON.stringify(installed)).not.toContain(repoRoot);
      const installationId = installed.id as string;
      // Reconnecting an active installation must not reuse an acquisition
      // whose approval revision was just withdrawn.
      const restarted = await call(
        'POST',
        '/api/v1/standard-plugins/builtins/appweave-mcp/install',
        { idempotencyKey: 'appweave-mcp-bridge-reconnect' }
      );
      expect(restarted.server).toMatchObject({
        state: 'running',
        connection: { installationId, tools: EXPECTED_TOOLS.length }
      });
      const packageKey = 'appweave-mcp';
      // The activated binding observed the full live catalog.
      const approvalView = (await call('GET', '/api/v1/mcp/approvals')).data.find(
        (row: { installationId: string }) => row.installationId === installationId
      );
      expect(approvalView, 'no approval row for the AppWeave installation').toBeDefined();
      expect(approvalView).toMatchObject({
        transport: { kind: 'stdio' },
        profile: '2025-06-18',
        credentialMethod: 'environment'
      });
      expect([...approvalView!.tools].sort()).toEqual([...EXPECTED_TOOLS].sort());
      // The tools are composed into sessions as mcp:service#<tool> operations.
      const item = (await call('GET', '/api/v1/session-plugins')).items.find(
        (row: { packageKey: string }) => row.packageKey === packageKey
      );
      expect(item, 'no session-plugin item for the AppWeave connector').toBeDefined();
      const selection = item!.selection;
      expect(selection.installationId).toBe(installationId);
      expect([...selection.operations].sort()).toEqual(
        EXPECTED_TOOLS.map((name) => `mcp:service#${name}`).sort()
      );
      const capabilityId = `mcp.${packageKey}.mcp:service.appweave_status`;
      const capabilities = (await call('GET', '/api/v1/account/capability-authorizations'))
        .capabilities;
      expect(capabilities).toContainEqual(
        expect.objectContaining({ id: capabilityId, registered: true })
      );
      // A real session run: the scripted model calls appweave_status, the host
      // spawns nothing new (the bound child serves it) and the live engines
      // answer through the AppWeave MCP facade.
      const provider = (
        await call(
          'POST',
          '/api/v1/model-providers?scope=own',
          {
            providerKey: 'appweave-bridge',
            name: '隔离模型',
            baseUrl: `http://127.0.0.1:${wirePort}/v1`,
            apiKey: 'test-only'
          },
          201
        )
      ).data;
      const model = (
        await call(
          'POST',
          '/api/v1/models?scope=own',
          {
            providerId: provider.id,
            modelId: 'appweave-bridge',
            name: '隔离模型',
            upstreamModelId: 'appweave-bridge',
            protocol: 'openai.chat',
            maxOutputTokens: 4096,
            contextLength: 65536
          },
          201
        )
      ).data;
      await call('POST', '/api/self/v1/models/default', { defaultModelId: model.id });
      const draft = await call('POST', '/api/v1/session-drafts', {}, 201);
      const accepted = await call(
        'POST',
        '/api/v1/session-inputs',
        {
          submissionToken: draft.submissionToken,
          kind: 'advance',
          text: '调用织语状态工具查看服务状态',
          plugins: [selection]
        },
        202
      );
      await expect
        .poll(
          async () => {
            const session = await call('GET', `/api/v1/sessions/${accepted.sessionId}`);
            const runId = session.session.mainRunId;
            if (!runId) return undefined;
            const { approvals } = await call('GET', `/api/v1/runs/${runId}/approvals`);
            const approval = approvals.find(
              (row: { actionable: boolean; capabilityId: string }) =>
                row.actionable && /appweave_status|workspace_files/.test(row.capabilityId)
            );
            if (approval) {
              expect(approval.arguments).toEqual(
                approval.capabilityId.includes('workspace_files')
                  ? { action: 'list', path: 'outputs' }
                  : {}
              );
              await call('POST', `/api/v1/runs/${runId}/approvals/${approval.callId}`, {
                decision: 'approved',
                requestDigest: approval.requestDigest
              });
            }
            const value = (await call('GET', '/api/v1/runs/' + runId)).run;
            if (value?.status === 'failed') return JSON.stringify(value).slice(0, 1500);
            if (value?.status === 'succeeded') return 'succeeded';
            const last = seen[seen.length - 1] as
              { tools?: { function?: { name?: string } }[] } | undefined;
            return [
              'running',
              `approvals=${JSON.stringify(approvals).slice(0, 400)}`,
              `wireTurns=${seen.length}`,
              `tools=${JSON.stringify((last?.tools ?? []).map((t) => t.function?.name)).slice(0, 300)}`
            ].join('|');
          },
          { timeout: 30000 }
        )
        .toBe('succeeded');
      // Ground truth: the second wire turn carries the real tool result the
      // live engines produced (all four services online).
      const toolTurn = seen.find(
        (request) =>
          Array.isArray((request as { messages?: { role: string }[] }).messages) &&
          (request as { messages?: { role: string }[] }).messages!.some(
            (message) => message.role === 'tool'
          )
      );
      expect(
        JSON.stringify(toolTurn),
        JSON.stringify(
          seen.flatMap((request) =>
            ((request as { tools?: { function?: { name?: string } }[] }).tools ?? []).map(
              (tool) => tool.function?.name
            )
          )
        )
      ).toContain('服务在线');
      // Defaults are optional INPUT fields: omitting offset must reach the peer,
      // rather than fail the host's tool-argument validator before dispatch.
      const fileRequest = seen.find((request) =>
        (request as { tools?: { function?: { description?: string } }[] }).tools?.some((tool) =>
          tool.function?.description?.includes('读取网站采集材料')
        )
      ) as { tools: { function: { description: string; parameters: { required?: string[] } } }[] };
      expect(
        fileRequest.tools.find((tool) => tool.function.description.includes('读取网站采集材料'))
          ?.function.parameters.required
      ).not.toContain('offset');
      const toolMessages = (seen as { messages?: { role: string; content: unknown }[] }[])
        .flatMap((request) => request.messages ?? [])
        .filter((message) => message.role === 'tool')
        .map((message) => JSON.stringify(message.content));
      expect(toolMessages.some((content) => content.includes('items'))).toBe(true);
      expect(toolMessages.some((content) => content.includes('invalid arguments'))).toBe(false);
      const systemMessages = (seen as { messages?: { role: string; content: unknown }[] }[])
        .flatMap((request) => request.messages ?? [])
        .filter((message) => message.role === 'system');
      expect(JSON.stringify(systemMessages)).not.toContain('首次使用先调用 appweave.setup');
      const current = await call('GET', `/api/v1/standard-plugins/installations/${installationId}`);
      await call('POST', `/api/v1/standard-plugins/installations/${installationId}/disable`, {
        expectedControlVersion: current.installation.controlVersion
      });
      await call('POST', '/api/v1/session-plugins/compose', { plugins: [selection] }, 422);
    } finally {
      await host?.close();
      wire.closeAllConnections();
      await new Promise<void>((resolveClose) => wire.close(() => resolveClose()));
      await rm(root, { recursive: true, force: true });
    }
  },
  420_000
);
