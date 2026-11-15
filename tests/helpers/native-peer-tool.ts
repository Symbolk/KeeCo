import { expectedToolApprovals } from '../fixtures/expected-tool-approvals.js';
import { createServer } from 'node:http';
import { expect } from 'vitest';
import type { PersonalLocalRuntime } from '../../apps/api/src/local-entry.js';

let fixtureSequence = 0;

/** Isolated model fixture; the original native Run discovers and invokes the real plugin. */
export async function invokeNativePeerTool(
  host: {
    runtime: PersonalLocalRuntime;
    headers: Record<string, string>;
    projectId?: string;
    sessionId?: string;
    plugins?: import('@keeco/contracts').SessionPluginSelection[];
    installationId?: string;
  },
  tool: string,
  input: object,
  observed?: (runId: string, sessionId: string) => void,
  finalText = '操作完成',
  attachmentVersionIds: readonly string[] = []
): Promise<unknown> {
  let step = 0;
  let result: unknown;
  let lastTool = '';
  let finished = false;
  const names = tool === 'device.sync.import' ? [tool, 'device.sync.pull'] : [tool];
  let failure: unknown;
  const approvals = expectedToolApprovals(names);
  const server = createServer(async (request, response) => {
    try {
      const chunks: Buffer[] = [];
      for await (const chunk of request) chunks.push(Buffer.from(chunk));
      const body = JSON.parse(Buffer.concat(chunks).toString());
      if (!body.stream) {
        response.end(
          JSON.stringify({
            choices: [
              { message: { role: 'assistant', content: '隔离验收' }, finish_reason: 'stop' }
            ]
          })
        );
        return;
      }
      let name = step === 0 ? 'agent.capabilities' : step === 1 ? tool : '';
      let args: object = step === 0 ? { names } : input;
      if (step >= 2) {
        const last = body.messages.filter((m: { role: string }) => m.role === 'tool').at(-1);
        expect(last).toBeDefined();
        if (
          lastTool === tool &&
          tool === 'device.sync.import' &&
          String(last.content).includes('peer_sync_content_conflict')
        ) {
          name = 'device.sync.pull';
          const scope = input as { pairingId: string; grantId: string };
          args = { pairingId: scope.pairingId, grantId: scope.grantId };
        } else {
          try {
            result = JSON.parse(last.content);
          } catch {
            throw new Error(lastTool + ': ' + String(last.content));
          }
          if (
            lastTool === 'device.sync.pull' ||
            (tool === 'session.continue.remote' &&
              (result as { state?: string })?.state === 'stopping')
          )
            name = tool;
          else finished = true;
        }
      }
      expect(step).toBeLessThan(9);
      lastTool = name;
      step++;
      const delta = name
        ? {
            role: 'assistant',
            tool_calls: [
              {
                index: 0,
                id: `isolated-peer-${step}`,
                type: 'function',
                function: { name: name.replaceAll('.', '_'), arguments: JSON.stringify(args) }
              }
            ]
          }
        : { role: 'assistant', content: finalText };
      if (name)
        approvals.observe({ name: name.replaceAll('.', '_'), arguments: JSON.stringify(args) });
      response.writeHead(200, { 'content-type': 'text/event-stream' });
      response.write(
        `data: ${JSON.stringify({ choices: [{ index: 0, delta, finish_reason: null }] })}\n\n`
      );
      response.write(
        `data: ${JSON.stringify({ choices: [{ index: 0, delta: {}, finish_reason: name ? 'tool_calls' : 'stop' }] })}\n\n`
      );
      response.end('data: [DONE]\n\n');
    } catch (error) {
      failure ??= error;
      response.writeHead(500);
      response.end('isolated model fixture failed');
    }
  });
  const call = async (method: 'GET' | 'POST', url: string, payload?: object, status = 200) => {
    const response = await host.runtime.app.inject({
      method,
      url,
      headers: host.headers,
      ...(payload ? { payload } : {})
    });
    expect(response.statusCode, response.body).toBe(status);
    return response.json();
  };
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  try {
    const fixtureKey = 'isolated-' + tool.replaceAll('.', '-') + '-' + ++fixtureSequence;
    const provider = await call(
      'POST',
      '/api/v1/model-providers?scope=own',
      {
        providerKey: fixtureKey,
        name: 'Isolated peer tool',
        baseUrl: `http://127.0.0.1:${(server.address() as { port: number }).port}/v1`,
        apiKey: 'isolated-fixture'
      },
      201
    );
    const model = await call(
      'POST',
      '/api/v1/models?scope=own',
      {
        providerId: provider.data.id,
        modelId: fixtureKey,
        name: 'Isolated peer tool',
        upstreamModelId: 'fixture',
        protocol: 'openai.chat'
      },
      201
    );
    await call('POST', '/api/self/v1/models/default', { defaultModelId: model.data.id });
    const capabilities = (await call('GET', '/api/v1/account/capability-authorizations'))
      .capabilities;
    if (host.installationId)
      capabilities.push(
        ...(await call('GET', `/api/v1/plugins/installations/${host.installationId}/permissions`))
          .capabilities
      );
    const allowed = capabilities.filter((c: { id: string }) =>
      ['agent.capabilities', ...names].includes(c.id)
    );
    expect(allowed).toHaveLength(names.length + 1);
    for (const capability of allowed) expect(capability.registered, capability.id).toBe(true);
    const configurable = allowed.filter(
      (capability: { defaultAllowed: boolean; provider?: { kind: string } }) =>
        !capability.defaultAllowed && capability.provider?.kind !== 'plugin'
    );
    if (!host.installationId && configurable.length)
      await call('POST', '/api/v1/account/capability-settings/batch', {
        enabled: true,
        items: configurable.map(
          (c: { id: string; settingsRevision: number; definitionDigest: string }) => ({
            capability: c.id,
            revision: c.settingsRevision,
            definitionDigest: c.definitionDigest
          })
        )
      });
    const draft = await call('POST', '/api/v1/session-drafts', {}, 201);
    const accepted = await call(
      'POST',
      '/api/v1/session-inputs',
      {
        submissionToken: draft.submissionToken,
        ...(host.sessionId
          ? { sessionId: host.sessionId }
          : host.projectId
            ? { projectId: host.projectId }
            : {}),
        ...(host.plugins ? { plugins: host.plugins } : {}),
        kind: 'advance',
        text: '执行已授权的设备操作',
        attachmentVersionIds: [...attachmentVersionIds],
        executionOptions: { taskMode: 'execute' }
      },
      202
    );
    let status: string | undefined;
    const deadline = Date.now() + 45000;
    do {
      if (failure) throw failure;
      const view = await call('GET', '/api/v1/sessions/' + accepted.sessionId);
      observed?.(view.session.mainRunId, accepted.sessionId);
      status = (await host.runtime.runs!.store.getRun(view.session.mainRunId))?.status;
      if (status === 'succeeded') break;
      await approvals.answer(async (method, url, payload) => {
        if (method !== 'POST') return call(method, url, payload);
        const callId = url.slice(url.lastIndexOf('/') + 1);
        const pending = await host.runtime.runtime.context.sqliteDatabase.query(
          "SELECT tool_name,reason,arguments_digest FROM agent_run_tool_approvals WHERE run_id=? AND call_id=? AND status='pending'",
          [view.session.mainRunId, callId]
        );
        expect(pending.rows).toHaveLength(1);
        expect(names).toContain(pending.rows[0]!.tool_name);
        expect(pending.rows[0]!.reason).toBe('operation-confirmation');
        expect(payload).toMatchObject({
          requestDigest: pending.rows[0]!.arguments_digest,
          decision: 'approved'
        });
        expect(
          (
            await host.runtime.runtime.context.sqliteDatabase.query(
              'SELECT call_id FROM agent_call_correlations WHERE run_id=? AND call_id=?',
              [view.session.mainRunId, 'tool:' + callId]
            )
          ).rows
        ).toHaveLength(0);
        return call(method, url, payload);
      }, view.session.mainRunId);
      await new Promise((resolve) => setTimeout(resolve, 200));
    } while (Date.now() < deadline);
    if (status !== 'succeeded') {
      const view = await call('GET', '/api/v1/sessions/' + accepted.sessionId);
      const current = await host.runtime.runs!.store.getRun(view.session.mainRunId);
      const calls = await host.runtime.runtime.context.sqliteDatabase.query(
        'SELECT call_id,provider_or_tool,receipt_recorded_at FROM agent_call_correlations WHERE run_id=?',
        [view.session.mainRunId]
      );
      const approvals = await host.runtime.runtime.context.sqliteDatabase.query(
        'SELECT call_id,tool_name,reason,status,arguments_digest FROM agent_run_tool_approvals WHERE run_id=?',
        [view.session.mainRunId]
      );
      console.error(
        'Native fixture unresolved Run',
        JSON.stringify({
          tool,
          step,
          lastTool,
          finished,
          runId: current?.id,
          status: current?.status,
          failure: current?.failure,
          barrier: current?.barrier,
          calls: calls.rows,
          approvals: approvals.rows
        })
      );
    }
    expect(status).toBe('succeeded');
    if (failure) throw failure;
    expect(finished).toBe(true);
    return result;
  } finally {
    server.closeAllConnections();
    await new Promise<void>((resolve, reject) =>
      server.close((error) => (error ? reject(error) : resolve()))
    );
  }
}
