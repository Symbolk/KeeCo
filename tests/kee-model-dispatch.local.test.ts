import { readFile } from 'node:fs/promises';
import { channel } from 'node:diagnostics_channel';
import { expect, it, vi } from 'vitest';
import { z } from 'zod';
import { newEntityId } from '@keeco/ids';
import { LocalConnectedModels } from '../apps/api/src/local-connected-models.js';
import { KeeStore } from '../apps/api/src/kee/store.js';
import { sessionPluginHost } from './helpers/session-plugin-host.js';

const modelFile = process.env.KEECO_ACCEPTANCE_MODEL_CONFIG;
it.skipIf(!modelFile)(
  'blocks a queued Kee observation at the real model dispatch after Sessions access changes',
  async () => {
    const model = z
      .object({
        baseUrl: z.url(),
        apiKey: z.string().min(1),
        modelId: z.string().regex(/^glm-5\.3(?:$|-)/i)
      })
      .parse(JSON.parse(await readFile(modelFile!, 'utf8')));
    const fixture = await sessionPluginHost({ admissionRuns: true });
    const { host, database } = fixture;
    const boot = await host.owners.bootstrap({ ip: '127.0.0.1', userAgent: 'Kee dispatch' });
    const headers = {
      origin: 'http://127.0.0.1',
      host: '127.0.0.1',
      cookie: 'isolated_session_plugin=' + boot.token
    };
    const api = async (url: string, payload?: object) => {
      const r = await host.app.inject({
        method: payload ? 'POST' : 'GET',
        url,
        headers,
        ...(payload ? { payload } : {})
      });
      expect(r.statusCode, url).toBeLessThan(300);
      return r.json();
    };
    const requests = channel('undici:request:create');
    let wireRequests = 0;
    const count = (message: unknown) => {
      if (
        (message as { request: { origin: string } }).request.origin ===
        new URL(model.baseUrl).origin
      )
        wireRequests++;
    };
    requests.subscribe(count);
    try {
      const provider = (
        await api('/api/v1/model-providers?scope=own', {
          providerKey: 'kee-acceptance',
          name: 'GLM',
          baseUrl: model.baseUrl,
          apiKey: model.apiKey
        })
      ).data;
      const catalog = (
        await api('/api/v1/models?scope=own', {
          providerId: provider.id,
          modelId: model.modelId,
          upstreamModelId: model.modelId,
          name: model.modelId,
          protocol: 'openai.chat'
        })
      ).data;
      await api('/api/self/v1/models/default', { defaultModelId: catalog.id });
      const sessionId = (
        await api('/api/v1/sessions', { title: '入口安排', commandKey: newEntityId() })
      ).sessionId;
      const submit = async (text: string) => {
        const detail = await api('/api/v1/sessions/' + sessionId);
        const draft = await api('/api/v1/session-drafts', { sessionId });
        await api('/api/v1/session-inputs', {
          sessionId,
          kind: 'context',
          text,
          submissionToken: draft.submissionToken,
          discussionPolicyRevision: detail.session.policyRevision
        });
        const items = (await api('/api/v1/sessions/' + sessionId + '/items')).items;
        return (items as { kind: string; payload: { text?: string }; itemId: string }[]).find(
          (i) => i.kind === 'user_message' && i.payload.text === text
        )!.itemId;
      };
      const original = await submit('周五展览从北门入场。');
      const decision = await api('/api/v1/highlights', {
        type: 'decision',
        scope: { kind: 'session', sessionId },
        source: { kind: 'session_item', sessionId, itemId: original }
      });
      await api('/api/v1/kee/events/' + decision.id + '/attention', {
        expectedRevision: null,
        guidance: '留意北门开放时间。',
        observationMode: 'represent-owner'
      });

      // Let the production worker read the source and resolve the real default model, then revoke.
      const resolveModel = LocalConnectedModels.prototype.defaultView;
      let revoked = false;
      vi.spyOn(LocalConnectedModels.prototype, 'defaultView').mockImplementationOnce(
        async function (this: LocalConnectedModels, ...args) {
          const selection = await resolveModel.apply(this, args);
          expect(selection.available).toBe(true);
          await fixture.setEnabled(false);
          revoked = true;
          return selection;
        }
      );
      const access = vi.spyOn(KeeStore.prototype, 'withRead');
      const item = await submit('管理方通知周五北门全天关闭。');
      await vi.waitFor(
        async () => {
          const rows = (
            await database.query('SELECT state FROM kee_inbox WHERE event_id=?', [
              item.slice('input:'.length)
            ])
          ).rows;
          expect(rows[0]?.state).toMatch(/^(unknown|failed)$/);
        },
        { timeout: 20_000 }
      );
      expect(revoked).toBe(true);
      // The final guard failed before transport. Keep the original membership throughout.
      expect(
        access.mock.settledResults.some(
          (result) =>
            result.type === 'rejected' &&
            result.value instanceof Error &&
            result.value.message === 'session_application_unavailable'
        )
      ).toBe(true);
      expect(wireRequests).toBe(0);
    } finally {
      requests.unsubscribe(count);
      vi.restoreAllMocks();
      await fixture.close();
    }
  },
  60_000
);
