/**
 * New sessions start as 新的会话; accepting a message generates a topic
 * only while that default remains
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
  DEFAULT_SESSION_TITLE,
  createMemorySessionCore,
  deriveSessionTitle,
  firstInputTextOf,
  type SessionActorRef,
  type SessionExecutionPort,
  type SessionTenantScope
} from '@keeco/session';
import {
  SessionTitleGeneration,
  cleanGeneratedTitle,
  deliveredDocumentHeadline,
  type DeliveryTitleFacts,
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
  it('preserves an authorized management title against later automatic summaries', async () => {
    const { store, titles, sessionId } = await started('原始问题');
    const current = (await store.getSession(scope, sessionId))!;
    expect(
      await titles.rename(scope, owner, sessionId, {
        title: '授权后整理的会话名称',
        source: 'delegated',
        expectedRevision: current.revision,
        eventId: 'management-title'
      })
    ).toMatchObject({ outcome: 'renamed', session: { titleSource: 'delegated' } });
    expect(
      await titles.rename(scope, owner, sessionId, {
        title: '自动摘要',
        source: 'auto',
        eventId: 'auto-title'
      })
    ).toMatchObject({ outcome: 'kept', reason: 'chosen_by_person' });
  });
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
  it('starts a new session with the default title', async () => {
    const { store, sessionId } = await started('帮我\n写一份季度复盘');
    expect((await store.getSession(scope, sessionId))?.title).toBe(DEFAULT_SESSION_TITLE);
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
 * Default titles are replaced as the submitting user on the admitted model.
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

  async function generator(
    reply: SessionTitleModelCall | string,
    extra: {
      pluginContext?: NonNullable<
        ConstructorParameters<typeof SessionTitleGeneration>[0]['pluginContext']
      >;
    } = {}
  ) {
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
      onError,
      ...extra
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

  it('only generates while the title is the default, with no turn limit', async () => {
    const { store, sessionId, complete, generation } = await generator('季度复盘');
    await expect(
      generation.generate(scope, sessionId, settled({ sourceInputSeq: 8 }))
    ).resolves.toMatchObject({ outcome: 'renamed' });
    await expect(
      generation.generate(scope, sessionId, settled({ sourceInputSeq: 9 }))
    ).resolves.toBeNull();
    expect(complete).toHaveBeenCalledTimes(1);
    expect((await store.getSession(scope, sessionId))?.title).toBe('季度复盘');
  });

  it('protects manual renames made during generation', async () => {
    const { store, titles, sessionId, complete, generation } = await generator('季度复盘');
    complete.mockImplementationOnce(async () => {
      await titles.rename(scope, owner, sessionId, {
        title: '我的季度复盘',
        source: 'manual',
        eventId: 'manual:during-generation'
      });
      return '模型的新标题';
    });
    await expect(generation.generate(scope, sessionId, settled())).resolves.toMatchObject({
      outcome: 'kept',
      reason: 'chosen_by_person'
    });
    expect((await store.getSession(scope, sessionId))?.title).toBe('我的季度复盘');
  });

  it('keeps a generated title when run progress changes the session revision', async () => {
    const { store, sessionId, complete, generation } = await generator('季度复盘');
    complete.mockImplementationOnce(async () => {
      await store.setMainRun(scope, sessionId, null);
      return '季度复盘';
    });
    await expect(generation.generate(scope, sessionId, settled())).resolves.toMatchObject({
      outcome: 'renamed',
      session: { title: '季度复盘' }
    });
  });

  it('can generate again when a person resets the title to the default', async () => {
    const { titles, sessionId, generation, complete } = await generator('季度复盘');
    await generation.generate(scope, sessionId, settled());
    await titles.rename(scope, owner, sessionId, {
      title: DEFAULT_SESSION_TITLE,
      source: 'manual',
      eventId: 'manual:reset'
    });
    complete.mockResolvedValueOnce('新的复盘计划');
    await expect(
      generation.generate(scope, sessionId, settled({ sourceInputSeq: 10 }))
    ).resolves.toMatchObject({ outcome: 'renamed', session: { title: '新的复盘计划' } });
  });

  it.each(['', DEFAULT_SESSION_TITLE])(
    'keeps the default for an unusable reply %j and retries on the next send',
    async (reply) => {
      const { store, sessionId, generation, complete } = await generator(reply);
      await generation.generate(scope, sessionId, settled());
      expect((await store.getSession(scope, sessionId))?.title).toBe(DEFAULT_SESSION_TITLE);
      complete.mockResolvedValueOnce('季度复盘');
      await expect(
        generation.generate(scope, sessionId, settled({ sourceInputSeq: 2 }))
      ).resolves.toMatchObject({ outcome: 'renamed' });
    }
  );

  it('leaves a person’s title, stopped and child runs, and unbound runs alone', async () => {
    const { store, titles, sessionId, complete, generation } = await generator('季度复盘');
    for (const run of [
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

  const delivered = (overrides: Partial<DeliveryTitleFacts> = {}): DeliveryTitleFacts => ({
    runId: 'run-1',
    callId: 'call-1',
    inputSeq: 1,
    principalUserId: owner.id,
    modelIdentifier: 'model-a',
    pluginName: '知识订阅',
    headline: '2026-11-25 科技趣闻日报：AI 纯代码手搓 MV',
    ...overrides
  });

  it('names a casual request by the plugins attached and what they are set to produce', async () => {
    const pluginContext = vi.fn(async () => '订阅方案：科技日报；AI 大模型');
    const { store, sessionId, complete, generation } = await generator('科技趣闻日报', {
      pluginContext
    });
    await generation.generate(
      scope,
      sessionId,
      settled({ plugins: ['知识订阅', ' 知识订阅 ', ''], pluginSelections: [] })
    );
    const call = complete.mock.calls[0]![0];
    expect(call.prompt).toContain(
      '<plugins>\n- 知识订阅\n订阅方案：科技日报；AI 大模型\n</plugins>'
    );
    expect(call.instruction).toContain('The plugins are context for the topic');
    expect(pluginContext).toHaveBeenCalledWith(scope, sessionId, owner.id, []);
    expect((await store.getSession(scope, sessionId))?.title).toBe('科技趣闻日报');
  });

  it('leaves the prompt to the conversation alone when no plugin is attached', async () => {
    const pluginContext = vi.fn(async () => '订阅方案：科技日报');
    const { sessionId, complete, generation } = await generator('季度复盘', { pluginContext });
    await generation.generate(scope, sessionId, settled());
    expect(complete.mock.calls[0]![0].prompt).not.toContain('<plugins>');
    expect(complete.mock.calls[0]![0].instruction).not.toContain('plugins are context');
    expect(pluginContext).not.toHaveBeenCalled();
  });

  it('renames an automatic title once a plugin delivers a document that answers the first input', async () => {
    const { store, sessionId, complete, generation, renamedEvents } =
      await generator('今日娱乐推荐');
    await generation.generate(scope, sessionId, settled());
    complete.mockResolvedValueOnce('科技趣闻日报');
    generation.afterDelivery(scope, sessionId, delivered());
    generation.afterDelivery(scope, sessionId, delivered());
    await vi.waitFor(async () =>
      expect((await store.getSession(scope, sessionId))?.title).toBe('科技趣闻日报')
    );
    expect(complete).toHaveBeenCalledTimes(2);
    const call = complete.mock.calls[1]![0];
    expect(call.prompt).toBe(
      '<conversation>\nUser: 帮我写一份季度复盘，覆盖收入、成本和下季度计划\n\n' +
        'Assistant: 2026-11-25 科技趣闻日报：AI 纯代码手搓 MV\n</conversation>\n' +
        '<plugins>\n- 知识订阅\n</plugins>'
    );
    expect(call.instruction).toContain('document a plugin delivered');
    expect(call.sourceEvidence).toEqual({
      inputs: [{ inputSeq: 1, audience: 'members' }],
      output: { inputSeq: 1, audience: 'members' }
    });
    const events = await renamedEvents();
    expect(events.at(-1)?.payload).toMatchObject({ title: '科技趣闻日报', source: 'auto' });
  });

  it('keeps a person’s title and ignores a document that answers a later input', async () => {
    const { store, titles, sessionId, complete, generation } = await generator('今日娱乐推荐');
    await generation.generate(scope, sessionId, settled());
    generation.afterDelivery(scope, sessionId, delivered({ callId: 'later', inputSeq: 2 }));
    const calls = complete.mock.calls.length;
    const revision = (await store.getSession(scope, sessionId))!.revision;
    await titles.rename(scope, owner, sessionId, {
      title: '我的标题',
      source: 'manual',
      expectedRevision: revision,
      eventId: 'manual:mine'
    });
    generation.afterDelivery(scope, sessionId, delivered({ callId: 'after-manual' }));
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(complete).toHaveBeenCalledTimes(calls);
    expect((await store.getSession(scope, sessionId))?.title).toBe('我的标题');
  });

  it('keeps a manual rename made while the delivered title is in flight', async () => {
    const { store, titles, sessionId, complete, generation } = await generator('今日娱乐推荐');
    await generation.generate(scope, sessionId, settled());
    complete.mockImplementationOnce(async () => {
      await titles.rename(scope, owner, sessionId, {
        title: '我的标题',
        source: 'manual',
        eventId: 'manual:during-delivery'
      });
      return '科技趣闻日报';
    });
    generation.afterDelivery(scope, sessionId, delivered());
    await vi.waitFor(() => expect(complete).toHaveBeenCalledTimes(2));
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect((await store.getSession(scope, sessionId))?.title).toBe('我的标题');
  });
});

describe('deliveredDocumentHeadline', () => {
  it.each([
    [
      { title: '科技趣闻日报', deck: 'AI 手搓 MV', date: '2026-11-25' },
      '',
      '2026-11-25 科技趣闻日报：AI 手搓 MV'
    ],
    [
      undefined,
      '# 2026-11-25 科技趣闻日报：AI 纯代码手搓\\*MV\\*\n\n正文',
      '2026-11-25 科技趣闻日报：AI 纯代码手搓*MV*'
    ],
    [undefined, '正文没有标题', ''],
    [{ title: '观测周报' }, '', '观测周报']
  ] as const)('%j + %j → %j', (document, text, headline) =>
    expect(deliveredDocumentHeadline(document, text)).toBe(headline)
  );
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
