import { acceptancePath } from '../scripts/acceptance/acceptance-location.mjs';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { newEntityId } from '@keeco/ids';
import { createIsolatedPeerHost } from './helpers/peer-host.js';
import { openConnectedCodingModel } from '../scripts/acceptance/connected-coding-model.js';

// No model substitute: four live gateway requests occupy the real host slots.
it.skipIf(process.env.KEECO_REAL_HARNESS_CAPACITY !== '1')(
  'drains a fifth session and same-session queue after four real runs occupy capacity',
  async () => {
    const root = await mkdtemp(join(tmpdir(), 'keeco-harness-capacity-'));
    let host: Awaited<ReturnType<typeof createIsolatedPeerHost>> | undefined;
    let model: Awaited<ReturnType<typeof openConnectedCodingModel>> | undefined;
    const report: Record<string, unknown> = { passed: false, cleaned: false };
    try {
      host = await createIsolatedPeerHost(root, 'capacity');
      const owner = host;
      model = await openConnectedCodingModel(
        acceptancePath(),
        process.env.KEECO_ACCEPTANCE_MODEL ?? 'sophnet/qwen3.7-max'
      );
      // Session-title generation also uses the real gateway, outside run slots.
      const runCalls = () => model!.calls.filter((call) => call.tools);
      const post = async (path: string, body: object) => {
        const response = await owner.post(path, body);
        expect(response.statusCode, response.body).toBeLessThan(300);
        return response.json();
      };
      const provider = await post('/api/v1/model-providers?scope=own', {
        providerKey: 'real-capacity',
        name: '并发验收',
        baseUrl: model.baseUrl,
        apiKey: model.apiKey
      });
      const catalog = await post('/api/v1/models?scope=own', {
        providerId: provider.data.id,
        modelId: 'real-capacity',
        name: '并发验收',
        upstreamModelId: model.model.modelId,
        protocol: 'openai.chat'
      });
      await post('/api/self/v1/models/default', { defaultModelId: catalog.data.id });
      const send = async (text: string, sessionId?: string, kind = 'advance') => {
        const draft = await post('/api/v1/session-drafts', {});
        return post('/api/v1/session-inputs', {
          submissionToken: draft.submissionToken,
          ...(sessionId ? { sessionId } : { projectId: owner.projectId }),
          kind,
          text
        });
      };
      const detail = async (sessionId: string) => {
        const response = await owner.runtime.app.inject({
          method: 'GET',
          url: `/api/v1/sessions/${sessionId}`,
          headers: owner.headers
        });
        expect(response.statusCode, response.body).toBe(200);
        return response.json();
      };
      const first = await Promise.all(
        Array.from({ length: 4 }, (_, index) =>
          send(`不要调用工具。请写至少100段中文计算机发展史，逐段编号。本次请求编号${index + 1}。`)
        )
      );
      await expect.poll(() => runCalls().length, { timeout: 60000, interval: 500 }).toBe(4);
      const fifth = await send('不要调用工具，只回答 FIFTH_OK。');
      const queued = await send('不要调用工具，只回答 QUEUED_OK。', first[0].sessionId, 'queue');
      await new Promise((resolve) => setTimeout(resolve, 2000));
      expect(runCalls()).toHaveLength(4);
      const initial = await Promise.all(first.map((item) => detail(item.sessionId)));
      expect(initial.every((item) => item.liveRun)).toBe(true);
      report.saturated = {
        liveRuns: initial.length,
        runCalls: runCalls().length,
        fifthSessionId: fifth.sessionId
      };
      for (const item of first) {
        const current = await detail(item.sessionId);
        await post(`/api/v1/sessions/${item.sessionId}/controls`, {
          controlToken: newEntityId(),
          action: 'stop',
          scope: 'run',
          expectedControlRevision: current.session.controlRevision
        });
      }
      for (const input of [fifth, queued]) {
        await expect
          .poll(
            async () => {
              const current = await detail(input.sessionId);
              return (
                !current.liveRun &&
                current.inputs.some(
                  (item: { id: string; status: string }) =>
                    item.id === input.inputId && ['applied', 'processed'].includes(item.status)
                )
              );
            },
            { timeout: 120000, interval: 1500 }
          )
          .toBe(true);
      }
      const runs = await owner.runtime.runtime.context.sqliteDatabase.query(
        'SELECT session_id,status,failure FROM agent_runs'
      );
      expect(runs.rows.filter((row) => row.status === 'canceled')).toHaveLength(4);
      expect(runs.rows.filter((row) => row.status === 'succeeded')).toHaveLength(2);
      expect(runCalls()).toHaveLength(6);
      report.runs = runs.rows;
      report.passed = true;
    } finally {
      report.calls = model?.calls;
      await host?.close();
      await model?.close();
      await rm(root, { recursive: true, force: true });
      report.cleaned = true;
      await mkdir('.local/harness-queue-review', { recursive: true });
      await writeFile(
        '.local/harness-queue-review/capacity-real.json',
        JSON.stringify(report, null, 2)
      );
    }
  },
  240000
);
