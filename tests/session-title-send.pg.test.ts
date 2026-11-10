import { existsSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import { DEFAULT_SESSION_TITLE, SessionService, SessionTitles } from '@keeco/session';
import { SessionTitleGeneration, type SessionTitleModelCall } from '@keeco/execution-plane';
import { fixture, owner, scope } from './helpers/session-question-fixture.js';

for (const pg of [false, true]) {
  const suite = pg && !existsSync('.local/test-database.yaml') ? describe.skip : describe;
  suite(`title generation on send (${pg ? 'PostgreSQL' : 'memory'})`, () => {
    it('preserves generated titles across concurrent run revision changes', async () => {
      const h = await fixture(pg);
      const titles = new SessionTitles({ store: h.store });
      await titles.rename(scope, owner, h.sessionId, {
        title: DEFAULT_SESSION_TITLE,
        source: 'manual',
        eventId: 'reset-for-send'
      });
      const generation = new SessionTitleGeneration({
        store: h.store,
        admission: h.admission,
        titles,
        complete: async () => {
          await h.store.setMainRun(scope, h.sessionId, null);
          return '季度复盘计划';
        }
      });
      await expect(
        generation.generate(scope, h.sessionId, {
          runId: 'title-revision',
          status: 'succeeded',
          runRole: 'root',
          output: null,
          sourceInputSeq: 1,
          principalUserId: owner.id,
          modelIdentifier: 'title-model',
          inputText: '整理季度复盘'
        })
      ).resolves.toMatchObject({ outcome: 'renamed', session: { title: '季度复盘计划' } });
      await generation.close();
    });
    it('accepts without waiting for the title or answer, persists once, and does not regenerate a named session', async () => {
      const h = await fixture(pg);
      let finish!: (title: string) => void;
      const complete = vi.fn<SessionTitleModelCall>(
        () =>
          new Promise((resolve) => {
            finish = resolve;
          })
      );
      const titles = new SessionTitles({ store: h.store });
      const generation = new SessionTitleGeneration({
        store: h.store,
        admission: h.admission,
        titles,
        complete
      });
      const sessions = new SessionService({
        store: h.store,
        admission: h.admission,
        execution: {
          ...h.execution,
          preflight: async () => ({
            ok: true,
            executionBinding: { model: { identifier: 'title-model' } }
          })
        },
        onInputAccepted: (...args) => generation.afterInput(...args)
      });
      const draft = await sessions.createDraft(scope.tenantId, owner);
      const body = {
        submissionToken: draft.submissionToken,
        kind: 'advance' as const,
        text: '帮我整理季度复盘计划'
      };
      const accepted = await sessions.submit(scope, owner, body);
      if (!accepted.ok) throw new Error(accepted.code);
      const sessionId = accepted.sessionId;
      expect((await h.store.getSession(scope, sessionId))?.title).toBe(DEFAULT_SESSION_TITLE);
      await vi.waitFor(() => expect(complete).toHaveBeenCalledTimes(1));
      expect(complete.mock.calls[0]?.[0]).toMatchObject({
        userId: owner.id,
        modelIdentifier: 'title-model'
      });
      expect(complete.mock.calls[0]?.[0].prompt).toContain(body.text);
      // The execution remains pending: title generation is not tied to settlement.
      expect((await h.store.getSession(scope, sessionId))?.mainRunId).toBeTruthy();
      await sessions.submit(scope, owner, body);
      expect(complete).toHaveBeenCalledTimes(1);
      finish('季度复盘计划');
      const events = async () =>
        (await h.store.listEvents(scope, sessionId, { afterSeq: -1 })).events.filter(
          (e) => e.type === 'session.renamed'
        );
      await vi.waitFor(async () => expect(await events()).toHaveLength(1));
      expect((await h.store.getSession(scope, sessionId))?.title).toBe('季度复盘计划');
      expect((await events())[0]?.payload).toMatchObject({ title: '季度复盘计划', source: 'auto' });
      const next = await sessions.createDraft(scope.tenantId, owner);
      await sessions.submit(scope, owner, {
        ...body,
        sessionId,
        submissionToken: next.submissionToken,
        text: '再补充成本分析'
      });
      await generation.close();
      expect(complete).toHaveBeenCalledTimes(1);
      expect(await events()).toHaveLength(1);
    });

    it('retries on a later accepted message after a provider failure', async () => {
      const h = await fixture(pg);
      const complete = vi
        .fn<SessionTitleModelCall>()
        .mockRejectedValueOnce(new Error('provider unavailable'))
        .mockResolvedValue('成本分析');
      const onError = vi.fn();
      const generation = new SessionTitleGeneration({
        store: h.store,
        admission: h.admission,
        titles: new SessionTitles({ store: h.store }),
        complete,
        onError
      });
      const sessions = new SessionService({
        store: h.store,
        admission: h.admission,
        execution: {
          ...h.execution,
          preflight: async () => ({
            ok: true,
            executionBinding: { model: { identifier: 'title-model' } }
          })
        },
        onInputAccepted: (...args) => generation.afterInput(...args)
      });
      const first = await sessions.createDraft(scope.tenantId, owner);
      const accepted = await sessions.submit(scope, owner, {
        submissionToken: first.submissionToken,
        kind: 'advance',
        text: '请帮我分析成本'
      });
      if (!accepted.ok) throw new Error(accepted.code);
      await vi.waitFor(() => expect(onError).toHaveBeenCalledTimes(1));
      expect((await h.store.getSession(scope, accepted.sessionId))?.title).toBe(
        DEFAULT_SESSION_TITLE
      );
      const next = await sessions.createDraft(scope.tenantId, owner);
      await sessions.submit(scope, owner, {
        sessionId: accepted.sessionId,
        submissionToken: next.submissionToken,
        kind: 'queue',
        text: '按人力与采购分类'
      });
      await vi.waitFor(async () =>
        expect((await h.store.getSession(scope, accepted.sessionId))?.title).toBe('成本分析')
      );
      expect(complete).toHaveBeenCalledTimes(2);
      await generation.close();
    });
  });
}
