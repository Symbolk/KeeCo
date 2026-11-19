import { expect, it } from 'vitest';
import { createServer } from 'node:http';
import { mkdtemp, rm } from 'node:fs/promises';
import { join, resolve, dirname } from 'node:path';
import { tmpdir } from 'node:os';
import { randomBytes } from 'node:crypto';
import { configSchema } from '@keeco/config';
import { startPersonalLocal } from '../apps/api/src/local-entry.js';

/**
 * Opt-in bridge verification for the AppWeave MCP edition (织语 MCP 版):
 * KeeCo locally launches the real stdio MCP server (`dist/mcp.js` from the
 * appweave-mcp project) through the operator-approved executable path, and a
 * session run drives the real `appweave_status` tool against the real engine
 * services. Nothing here is simulated: the child, the MCP handshake, the tool
 * catalog, the DSH projection and the model loop are all live.
 *
 * Preconditions (deliberately NOT arranged by this file):
 * - APPWEAVE_MCP_DIST=<absolute path to appweave-mcp/appweave-mcp/dist/mcp.js>
 *   (build with: pnpm install --ignore-workspace && pnpm build in that package)
 * - The four engine services running on their default loopback ports
 *   (tracer-webapp :14567, context-model :14569, tracer-db :14570,
 *   build-orchestrator :14571); `node dist/cli.js status` must report 4/4.
 * Skipped when APPWEAVE_MCP_DIST is unset, so `npm run check` never needs the
 * external project.
 */

const dist = process.env.APPWEAVE_MCP_DIST;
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
  'skill_export'
];

async function requireEngines() {
  const probe = await fetch('http://127.0.0.1:14567/api/healthz', {
    signal: AbortSignal.timeout(2000)
  }).catch(() => null);
  if (!probe?.ok)
    throw new Error(
      'AppWeave engine services are not reachable on 127.0.0.1 (tracer-webapp :14567 first). Start the four services before running this test.'
    );
}

it.skipIf(!dist)(
  'launches the real AppWeave stdio MCP server, projects its tools and executes one through a session',
  async () => {
    await requireEngines();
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
      const call =
        tool && !answered ? { name: tool.function.name, arguments: JSON.stringify({}) } : null;
      response.writeHead(200, { 'content-type': 'text/event-stream' });
      const delta = call
        ? {
            tool_calls: [{ index: 0, id: 'appweave-bridge-call', type: 'function', function: call }]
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
        appweaveMcp: { repoRoot },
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
      // Operator-approved stdio program registered through the user surface.
      const registered = await call('POST', '/api/v1/standard-plugins/mcp-registrations', {
        name: '织语 AppWeave MCP',
        transport: 'stdio',
        command: 'appweave-mcp',
        args: [],
        idempotencyKey: 'appweave-mcp-bridge-1'
      });
      const installationId = registered.plugin.installationId as string;
      expect(registered.plugin.status).toBe('installed_disabled');
      const packageKey = registered.plugin.packageKey as string;
      const inspected = await call(
        'GET',
        `/api/v1/standard-plugins/installations/${installationId}`
      );
      // stdio approval: empty endpoint fields, the sealed environment carries
      // APPWEAVE_REPO so the materialized child resolves the workspace root.
      const approved = await call(
        'POST',
        '/api/v1/mcp/approvals',
        {
          installationId,
          componentId: 'mcp:service',
          packageDigest: inspected.revision.digest,
          expectedRevision: null,
          url: '',
          addresses: [],
          allowPrivateNetwork: false,
          // The AppWeave MCP edition (SDK 1.20) speaks 2025-06-18; the
          // default KeeCo profile pins 2026-07-28 and would refuse the handshake.
          profile: '2025-06-18',
          tools: EXPECTED_TOOLS,
          headers: {},
          environment: { APPWEAVE_REPO: repoRoot }
        },
        201
      );
      expect(JSON.stringify(approved)).not.toContain(repoRoot);
      const enabled = await call(
        'POST',
        `/api/v1/standard-plugins/installations/${installationId}/enable`,
        { expectedControlVersion: inspected.installation.controlVersion }
      );
      const enabledSnapshot = await call(
        'GET',
        `/api/v1/standard-plugins/installations/${installationId}`
      );
      expect(
        enabled.observedState,
        JSON.stringify(enabledSnapshot.control?.acquisitions ?? [])
      ).toBe('active');
      // The activated binding observed the live catalog: all 24 tools served.
      const approvalView = (await call('GET', '/api/v1/mcp/approvals')).data.find(
        (row: { installationId: string }) => row.installationId === installationId
      );
      expect(approvalView, 'no approval row for the AppWeave installation').toBeDefined();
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
            protocol: 'openai.chat'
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
                row.actionable && row.capabilityId.includes('appweave_status')
            );
            if (approval) {
              expect(approval.arguments).toEqual({});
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
          seen.flatMap((request) => (request.tools ?? []).map((t) => t.function?.name))
        )
      ).toContain('服务在线');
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
  240_000
);
