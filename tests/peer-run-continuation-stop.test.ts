import { createServer } from 'node:http';
import { mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { expect, it } from 'vitest';
import type { PeerGrantView } from '@keeco/contracts';
import { createIsolatedPeerHost } from './helpers/peer-host.js';
import { invokeNativePeerTool } from './helpers/native-peer-tool.js';

it('requests the live predecessor to stop and only seals after the original writer drains', async () => {
  const root = await mkdtemp(join(tmpdir(), 'keeco-peer-stop-'));
  const a = await createIsolatedPeerHost(root, 'source'),
    b = await createIsolatedPeerHost(root, 'target');
  let sourceCalls = 0,
    targetCalls = 0;
  const sourceModel = createServer(async (req, res) => {
    const chunks: Buffer[] = [];
    for await (const chunk of req) chunks.push(Buffer.from(chunk));
    const body = JSON.parse(Buffer.concat(chunks).toString());
    if (!body.stream) {
      res.end(
        JSON.stringify({
          choices: [
            {
              message: { role: 'assistant', content: 'Stopped predecessor' },
              finish_reason: 'stop'
            }
          ]
        })
      );
      return;
    }
    sourceCalls++;
    res.writeHead(200, { 'content-type': 'text/event-stream' });
    res.write(': awaiting isolated cancellation\n\n');
  });
  let releaseTarget: () => void = () => {};
  const targetGate = new Promise<void>((resolve) => {
    releaseTarget = resolve;
  });
  const targetModel = createServer(async (req, res) => {
    for await (const _chunk of req) {
      /* consume the request */
    }
    targetCalls++;
    await targetGate;
    res.writeHead(200, { 'content-type': 'text/event-stream' });
    res.write(
      `data: ${JSON.stringify({ choices: [{ index: 0, delta: { role: 'assistant', content: '已接续' }, finish_reason: null }] })}\n\n`
    );
    res.write(
      `data: ${JSON.stringify({ choices: [{ index: 0, delta: {}, finish_reason: 'stop' }] })}\n\n`
    );
    res.end('data: [DONE]\n\n');
  });
  const configure = async (host: typeof a, server: typeof sourceModel, key: string) => {
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const provider = await host.post('/api/v1/model-providers?scope=own', {
      providerKey: key,
      name: key,
      baseUrl: `http://127.0.0.1:${(server.address() as { port: number }).port}/v1`,
      apiKey: 'isolated-fixture'
    });
    expect(provider.statusCode, provider.body).toBe(201);
    const model = await host.post('/api/v1/models?scope=own', {
      providerId: provider.json().data.id,
      modelId: key,
      name: key,
      upstreamModelId: 'fixture',
      protocol: 'openai.chat'
    });
    expect(model.statusCode, model.body).toBe(201);
    expect(
      (await host.post('/api/self/v1/models/default', { defaultModelId: model.json().data.id }))
        .statusCode
    ).toBe(200);
  };
  try {
    await configure(a, sourceModel, 'isolated-held-source');
    await configure(b, targetModel, 'isolated-continued-target');
    const invitation = await b.command<{ code: string }>('invite');
    const { pairingId } = await a.command<{ pairingId: string }>('join', { code: invitation.code });
    await b.command('decide', { pairingId, approve: true });
    await a.command('sync', { pairingId });
    const pair = await a.service.trust.owned(a.token, pairingId);
    const draft = await a.post('/api/v1/session-drafts');
    expect(draft.statusCode, draft.body).toBe(201);
    const accepted = await a.post('/api/v1/session-inputs', {
      submissionToken: draft.json().submissionToken,
      projectId: a.projectId,
      kind: 'advance',
      text: '继续这项任务',
      executionOptions: { taskMode: 'execute' }
    });
    expect(accepted.statusCode, accepted.body).toBe(202);
    const sessionId = accepted.json().sessionId as string;
    await expect.poll(() => sourceCalls, { timeout: 10000 }).toBe(1);
    const sourceRunId = String(
      (
        await a.runtime.runtime.context.sqliteDatabase.query(
          'SELECT main_run_id FROM sessions WHERE id=?',
          [sessionId]
        )
      ).rows[0]!.main_run_id
    );
    expect((await a.runtime.runs!.store.getRun(sourceRunId))?.status).toBe('running');
    const sourceGrant = await a.command<PeerGrantView>('grant', {
      pairingId,
      resourceId: pair.localDeviceId,
      action: 'resource.sync',
      purpose: 'isolated stopped continuation',
      ttlSeconds: 3600,
      sync: {
        resourceKind: 'session',
        resourceIds: [sessionId],
        includeContent: true,
        allowImport: false,
        retentionSeconds: 3600
      }
    });
    const targetGrant = await b.command<PeerGrantView>('grant', {
      pairingId,
      resourceId: pair.peerDeviceId,
      action: 'task.execute',
      purpose: 'isolated continuation execution',
      ttlSeconds: 3600,
      execution: { maxCalls: 4, runDeadlineMs: 120000, budgetCents: 100 }
    });
    const result = (await invokeNativePeerTool(a, 'session.continue.remote', {
      runId: sourceRunId,
      target: `device:${pair.peerDeviceId}:${targetGrant.id}`,
      sourceGrantId: sourceGrant.id
    })) as { checkpointId: string };
    expect(result).toHaveProperty('checkpointId');
    expect((await a.runtime.runs!.store.getRun(sourceRunId))?.status).toBe('canceled');
    expect(
      (
        await a.runtime.runtime.context.sqliteDatabase.query(
          'SELECT run_id FROM agent_session_mappings WHERE run_id=? AND released_at IS NULL',
          [sourceRunId]
        )
      ).rows
    ).toHaveLength(0);
    expect(
      (
        await a.runtime.runtime.context.sqliteDatabase.query(
          "SELECT id FROM agent_checkpoints WHERE run_id=? AND reason='sealed-remote-continuation-v1'",
          [sourceRunId]
        )
      ).rows
    ).toHaveLength(1);
    await expect.poll(() => targetCalls, { timeout: 15000 }).toBe(1);
    await a.close();
    releaseTarget();
    await expect
      .poll(
        async () =>
          String(
            (await b.runtime.runtime.context.sqliteDatabase.query('SELECT status FROM agent_runs'))
              .rows[0]?.status
          ),
        { timeout: 15000 }
      )
      .toBe('succeeded');
    expect(sourceCalls).toBe(1);
    expect(targetCalls).toBe(1);
  } finally {
    releaseTarget();
    for (const server of [sourceModel, targetModel]) {
      server.closeAllConnections();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
    await a.close();
    await b.close();
    await rm(root, { recursive: true, force: true });
  }
}, 300_000);
