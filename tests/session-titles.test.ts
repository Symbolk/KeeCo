/**
 * Session titles (2026-10-05): a new session is named after its first
 * message; the agent may replace that automatic name once the topic is clear
 * but never a name a person chose (unless the user asked for it); only the
 * owner renames; every change is announced as one `session.renamed` fact.
 *
 */
import { describe, expect, it, vi } from 'vitest';
import {
  InMemorySessionAdmission,
  InMemorySessionStore,
  SessionService,
  SessionTitles,
  createMemorySessionCore,
  deriveSessionTitle,
  firstInputTextOf,
  type SessionActorRef,
  type SessionExecutionPort,
  type SessionTenantScope
} from '@keeco/session';
import {
  SessionTitleGeneration,
  TITLE_GENERATION_TURNS,
  cleanGeneratedTitle,
  type SessionTitleModelCall,
  type TitleTurnFacts
} from '@keeco/execution-plane';

const TENANT = 'tenant-title';
const WORKSPACE = 'ws-title';
const scope: SessionTenantScope = { tenantId: TENANT };
const owner: SessionActorRef = {
  type: 'human',
  id: 'u1',
  authorityCeiling: { tenantId: TENANT, workspaceId: WORKSPACE }
};
const stranger: SessionActorRef = { ...owner, id: 'u2' };

class InlinePort implements SessionExecutionPort {
  private seq = 0;
  async preflight(): Promise<{ ok: true }> {
    return { ok: true };
  }
  async submitRun(): Promise<{ outcome: 'created'; runId: string }> {
    this.seq += 1;
    return { outcome: 'created', runId: `run-${this.seq}` };
  }
  async cancelRun(): Promise<boolean> {
    return true;
  }
}

async function started(text: string) {
  const core = createMemorySessionCore();
  const store = new InMemorySessionStore(core);
  const admission = new InMemorySessionAdmission(core);
  const service = new SessionService({ store, admission, execution: new InlinePort() });
  const credential = await service.createDraft(TENANT, owner);
  const submitted = await service.submit({ tenantId: TENANT, workspaceId: WORKSPACE }, owner, {
    submissionToken: credential.submissionToken,
    text,
    kind: 'advance'
  });
  if (!submitted.ok) throw new Error(submitted.code);
  const titles = new SessionTitles({ store, firstInputText: firstInputTextOf(admission) });
  const renamedEvents = async () =>
    (await store.listEvents(scope, submitted.sessionId, { limit: 100 })).events.filter(
      (event) => event.type === 'session.renamed'
    );
  return { store, admission, titles, sessionId: submitted.sessionId, renamedEvents };
}

describe('deriveSessionTitle', () => {
  it('puts the first message on one line and caps it at 60 characters', () => {
    expect(deriveSessionTitle('  帮我\n\t写一份   季度复盘\u200b ')).toBe('帮我 写一份 季度复盘');
    const long = deriveSessionTitle('字'.repeat(80));
    expect([...long]).toHaveLength(60);
    expect(long.endsWith('…')).toBe(true);
    expect(deriveSessionTitle(' \n ')).toBe('');
  });
});

describe('SessionTitles', () => {
  it('repairs a missing announcement after a title commit and refuses model requested overrides', async () => {
    const { store, titles, sessionId, renamedEvents } = await started('原始问题');
    const append = vi
      .spyOn(store, 'appendEvents')
      .mockRejectedValueOnce(new Error('lost connection'));
    const intent = { title: '人工命名', source: 'manual' as const, eventId: 'retry-title' };
    await expect(titles.rename(scope, owner, sessionId, intent)).rejects.toThrow('lost connection');
    append.mockRestore();
    await titles.rename(scope, owner, sessionId, intent);
    expect(await renamedEvents()).toHaveLength(1);
    await expect(
      titles.rename(scope, owner, sessionId, {
        title: '模型擅自改名',
        source: 'requested',
        eventId: 'model-override'
      })
    ).resolves.toMatchObject({ outcome: 'kept', reason: 'chosen_by_person' });
  });
  it('names a new session after its first message', async () => {
    const { store, sessionId } = await started('帮我\n写一份季度复盘');
    expect((await store.getSession(scope, sessionId))?.title).toBe('帮我 写一份季度复盘');
  });

  it('lets the agent replace the automatic title and announces it once', async () => {
    const { store, titles, sessionId, renamedEvents } = await started('帮我写一份季度复盘');
    const result = await titles.rename(scope, owner, sessionId, {
      title: '季度复盘',
      source: 'auto',
      eventId: 'run-1:call-1'
    });
    expect(result.outcome).toBe('renamed');
    const session = await store.getSession(scope, sessionId);
    expect(session?.title).toBe('季度复盘');
    const events = await renamedEvents();
    expect(events).toHaveLength(1);
    expect(events[0]?.payload).toMatchObject({
      title: '季度复盘',
      revision: session?.revision,
      source: 'auto'
    });
    // A retried tool call with the same title changes nothing.
    await expect(
      titles.rename(scope, owner, sessionId, {
        title: '季度复盘',
        source: 'auto',
        eventId: 'run-1:call-1'
      })
    ).resolves.toMatchObject({ outcome: 'kept', reason: 'unchanged' });
    expect(await renamedEvents()).toHaveLength(1);
  });

  it('never lets an automatic title replace a name a person chose, unless asked', async () => {
    const { store, titles, sessionId } = await started('帮我写一份季度复盘');
    const revision = (await store.getSession(scope, sessionId))!.revision;
    await expect(
      titles.rename(scope, owner, sessionId, {
        title: 'Q3 复盘（定稿）',
        source: 'manual',
        expectedRevision: revision,
        eventId: `manual:${sessionId}:${revision}`
      })
    ).resolves.toMatchObject({ outcome: 'renamed' });
    await expect(
      titles.rename(scope, owner, sessionId, {
        title: '季度复盘',
        source: 'auto',
        eventId: 'run-2:call-1'
      })
    ).resolves.toMatchObject({ outcome: 'kept', reason: 'chosen_by_person' });
    expect((await store.getSession(scope, sessionId))?.title).toBe('Q3 复盘（定稿）');
    await expect(
      titles.rename(scope, owner, sessionId, {
        title: '季度复盘',
        source: 'requested',
        userRequested: true,
        eventId: 'run-3:call-1'
      })
    ).resolves.toMatchObject({ outcome: 'renamed' });
  });

  it('keeps a person’s long title whole but caps an agent title', async () => {
    const { store, titles, sessionId } = await started('开始');
    const revision = (await store.getSession(scope, sessionId))!.revision;
    const manual = '标'.repeat(120);
    await titles.rename(scope, owner, sessionId, {
      title: manual,
      source: 'manual',
      expectedRevision: revision,
      eventId: 'manual:long'
    });
    expect((await store.getSession(scope, sessionId))?.title).toBe(manual);
    await titles.rename(scope, owner, sessionId, {
      title: '题'.repeat(120),
      source: 'requested',
      userRequested: true,
      eventId: 'run-1:call-1'
    });
    expect([...(await store.getSession(scope, sessionId))!.title]).toHaveLength(60);
  });

  it('refuses a non-owner, an empty title and a stale manual revision', async () => {
    const { store, titles, sessionId, renamedEvents } = await started('帮我写一份季度复盘');
    await expect(
      titles.rename(scope, stranger, sessionId, {
        title: '别人的名字',
        source: 'manual',
        eventId: 'manual:stranger'
      })
    ).resolves.toMatchObject({ outcome: 'refused', code: 'permission_denied' });
    await expect(
      titles.rename(scope, owner, sessionId, { title: ' \n ', source: 'auto', eventId: 'blank' })
    ).resolves.toMatchObject({ outcome: 'refused', code: 'invalid_title' });
    const revision = (await store.getSession(scope, sessionId))!.revision;
    await expect(
      titles.rename(scope, owner, sessionId, {
        title: '过期的修改',
        source: 'manual',
        expectedRevision: revision - 1,
        eventId: 'manual:stale'
      })
    ).resolves.toMatchObject({ outcome: 'revision_conflict' });
    expect(await renamedEvents()).toHaveLength(0);
  });
});

/**
 * 2026-10-05: after an early turn settles, the automatic title is replaced by
 * a short model-written topic — as the run's own user, on the run's model.
 */
describe('SessionTitleGeneration', () => {
  const settled = (overrides: Partial<TitleTurnFacts> = {}): TitleTurnFacts => ({
    runId: 'run-1',
    status: 'succeeded',
    runRole: 'root',
    output: '下面是季度复盘的结构与要点。',
    sourceInputSeq: 1,
    principalUserId: owner.id,
    modelIdentifier: 'model-a',
    ...overrides
  });

  async function generator(reply: SessionTitleModelCall | string) {
    const session = await started('帮我写一份季度复盘，覆盖收入、成本和下季度计划');
    const complete = vi.fn<SessionTitleModelCall>(
      typeof reply === 'string' ? async () => reply : reply
    );
    const onError = vi.fn();
    const generation = new SessionTitleGeneration({
      titles: session.titles,
      store: session.store,
      admission: session.admission,
      complete,
      onError
    });
    return { ...session, complete, onError, generation };
  }

  it('writes a cleaned topic as the run user and announces it as automatic', async () => {
    const { store, sessionId, complete, generation, renamedEvents } =
      await generator('标题：“季度复盘计划。”\n（解释）');
    await expect(generation.generate(scope, sessionId, settled())).resolves.toMatchObject({
      outcome: 'renamed'
    });
    expect((await store.getSession(scope, sessionId))?.title).toBe('季度复盘计划');
    const call = complete.mock.calls[0]![0];
    expect(call).toMatchObject({ tenantId: TENANT, userId: owner.id, modelIdentifier: 'model-a' });
    expect(call.prompt).toContain('帮我写一份季度复盘');
    expect(call.prompt).toContain('下面是季度复盘的结构与要点。');
    const events = await renamedEvents();
    expect(events).toHaveLength(1);
    expect(events[0]?.payload).toMatchObject({ title: '季度复盘计划', source: 'auto' });
  });

  it('titles a conversation whose first turn failed from the question alone', async () => {
    const { store, sessionId, complete, generation } = await generator('季度复盘');
    await generation.generate(scope, sessionId, settled({ status: 'failed', output: null }));
    expect(complete.mock.calls[0]![0].prompt).not.toContain('Assistant:');
    expect((await store.getSession(scope, sessionId))?.title).toBe('季度复盘');
  });

  it('regenerates automatic titles through the early turns, then preserves the topic', async () => {
    const { store, sessionId, complete, generation, renamedEvents } = await generator('季度复盘');
    for (let turn = 1; turn <= TITLE_GENERATION_TURNS; turn++) {
      complete.mockResolvedValueOnce(`季度复盘计划${turn}`);
      await expect(
        generation.generate(
          scope,
          sessionId,
          settled({ runId: `run-${turn}`, sourceInputSeq: turn })
        )
      ).resolves.toMatchObject({ outcome: 'renamed' });
    }
    await expect(
      generation.generate(
        scope,
        sessionId,
        settled({ runId: 'run-late', sourceInputSeq: TITLE_GENERATION_TURNS + 1 })
      )
    ).resolves.toBeNull();
    expect(complete).toHaveBeenCalledTimes(TITLE_GENERATION_TURNS);
    expect((await store.getSession(scope, sessionId))?.title).toBe(
      `季度复盘计划${TITLE_GENERATION_TURNS}`
    );
    expect(await renamedEvents()).toHaveLength(TITLE_GENERATION_TURNS);
  });

  it('preserves a manual rename made while regeneration is in flight', async () => {
    const { store, titles, sessionId, complete, generation } = await generator('季度复盘');
    await generation.generate(scope, sessionId, settled());
    complete.mockImplementationOnce(async () => {
      await titles.rename(scope, owner, sessionId, {
        title: '我的季度复盘',
        source: 'manual',
        eventId: 'manual:during-generation'
      });
      return '模型的新标题';
    });
    await expect(
      generation.generate(scope, sessionId, settled({ runId: 'run-2', sourceInputSeq: 2 }))
    ).resolves.toMatchObject({ outcome: 'kept', reason: 'chosen_by_person' });
    expect(complete).toHaveBeenCalledTimes(2);
    expect((await store.getSession(scope, sessionId))?.title).toBe('我的季度复盘');
  });

  it('leaves a person’s title, late turns, stopped and child runs, and unbound runs alone', async () => {
    const { store, titles, sessionId, complete, generation } = await generator('季度复盘');
    for (const run of [
      settled({ sourceInputSeq: TITLE_GENERATION_TURNS + 1 }),
      settled({ sourceInputSeq: 1, answeringInputSeq: TITLE_GENERATION_TURNS + 1 }),
      settled({ status: 'canceled' }),
      settled({ runRole: 'child' }),
      settled({ principalUserId: '' }),
      settled({ modelIdentifier: '' })
    ])
      await expect(generation.generate(scope, sessionId, run)).resolves.toBeNull();
    const revision = (await store.getSession(scope, sessionId))!.revision;
    await titles.rename(scope, owner, sessionId, {
      title: '我的复盘',
      source: 'manual',
      expectedRevision: revision,
      eventId: 'manual:mine'
    });
    await expect(generation.generate(scope, sessionId, settled())).resolves.toBeNull();
    expect(complete).not.toHaveBeenCalled();
    expect((await store.getSession(scope, sessionId))?.title).toBe('我的复盘');
  });

  it('attempts each run once in the background and reports a failed call', async () => {
    const { sessionId, complete, onError, generation } = await generator(async () => {
      throw new Error('model_unavailable');
    });
    generation.afterTurn(scope, sessionId, settled());
    generation.afterTurn(scope, sessionId, settled());
    await vi.waitFor(() => expect(onError).toHaveBeenCalledTimes(1));
    expect(complete).toHaveBeenCalledTimes(1);
    expect(onError.mock.calls[0]![0]).toBe(sessionId);
  });

  it('abandons an in-flight title when closed', async () => {
    const { store, sessionId, generation } = await generator(
      ({ signal }) =>
        new Promise((_resolve, reject) =>
          signal.addEventListener('abort', () => reject(signal.reason), { once: true })
        )
    );
    const before = (await store.getSession(scope, sessionId))?.title;
    generation.afterTurn(scope, sessionId, settled());
    await generation.close();
    generation.afterTurn(scope, sessionId, settled({ runId: 'run-2' }));
    expect((await store.getSession(scope, sessionId))?.title).toBe(before);
  });
});

describe('cleanGeneratedTitle', () => {
  it.each([
    ['**季度复盘**', '季度复盘'],
    ['Title: "Quarterly review."', 'Quarterly review'],
    ['\n\n《Agent OS 研究》\n补充说明', 'Agent OS 研究'],
    ['“季度复盘”。', '季度复盘'],
    ['Node.js 部署', 'Node.js 部署'],
    ['   ', '']
  ])('%j → %j', (raw, title) => expect(cleanGeneratedTitle(raw)).toBe(title));
});
