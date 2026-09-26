import { expect, it } from 'vitest';
import {
  collaborationProtocolId,
  collaborationProtocolResponseSchema,
  type CollaborationProtocolResponse,
  type CollaborationWork
} from '@keeco/contracts';

/** Transport-neutral cases; hosts supply authentication and independent test fixtures. */
export interface CollaborationProtocolHarness {
  collaborationId: string;
  createBody: Record<string, unknown>;
  replacementId: string;
  send(user: string | null, input: unknown): Promise<unknown>;
  restart(): Promise<void>;
  revokeProducer(): Promise<void>;
}
export function collaborationProtocolConformance(getHarness: () => CollaborationProtocolHarness) {
  const envelope = (method: string, params: unknown, extra = {}) => ({
    protocol: collaborationProtocolId,
    requestId: 'correlation',
    offer: { versions: ['0.1'], requiredCapabilities: [] },
    collaborationId: getHarness().collaborationId,
    method,
    params,
    ...extra
  });
  const send = async (
    user: string | null,
    input: unknown
  ): Promise<CollaborationProtocolResponse> =>
    collaborationProtocolResponseSchema.parse(await getHarness().send(user, input));
  const mutation = (result: CollaborationProtocolResponse): CollaborationWork => {
    expect(result.ok).toBe(true);
    if (!result.ok || !('work' in result.result)) throw new Error('Expected work mutation');
    return result.result.work;
  };
  const create = () => send('owner', envelope('work.create', getHarness().createBody));
  const command = (user: string, work: CollaborationWork, action: string, more = {}) =>
    send(
      user,
      envelope('work.command', {
        workId: work.id,
        command: {
          requestKey: `${action}-${work.version}`,
          expectedVersion: work.version,
          action,
          ...more
        }
      })
    );
  const list = () => send('owner', envelope('work.list', {}));

  it('negotiates exact versions/capabilities and rejects unsupported offers without mutations', async () => {
    const body = getHarness().createBody;
    expect(
      await send('owner', envelope('work.create', body, { offer: { versions: ['99.0'] } }))
    ).toMatchObject({
      ok: false,
      version: null,
      requestId: 'correlation',
      error: { code: 'protocol_version_unsupported' }
    });
    expect(
      await send(
        'owner',
        envelope('work.create', body, {
          offer: { versions: ['0.1'], requiredCapabilities: ['external-agent-auth'] }
        })
      )
    ).toMatchObject({ ok: false, error: { code: 'protocol_capability_unsupported' } });
    expect(await list()).toMatchObject({ ok: true, result: { items: [] } });
    expect(
      await send(
        'owner',
        envelope('work.create', body, {
          offer: { versions: ['99.0', '0.1'], requiredCapabilities: ['independent-review'] }
        })
      )
    ).toMatchObject({ ok: true, version: '0.1', requestId: 'correlation' });
  });

  it('rejects forged identity, unknown fields, malformed commands and unauthenticated requests', async () => {
    expect(await send(null, envelope('work.create', getHarness().createBody))).toMatchObject({
      ok: false,
      requestId: null,
      error: { code: 'authentication_required' }
    });
    for (const input of [
      envelope('work.create', getHarness().createBody, { actor: { userId: 'owner' } }),
      envelope('work.create', { ...getHarness().createBody, actorId: 'owner' }),
      envelope('work.command', {
        workId: 'missing',
        command: { action: 'complete', expectedVersion: 0, requestKey: 'bad' }
      }),
      envelope('unknown', {}),
      envelope('work.list', { limit: 101 })
    ])
      expect(await send('owner', input)).toMatchObject({
        ok: false,
        error: { code: 'protocol_invalid' }
      });
    expect(await send('stranger', envelope('work.list', {}))).toMatchObject({
      ok: false,
      error: { code: 'work_forbidden' }
    });
    expect(
      await send('owner', envelope('work.list', {}, { collaborationId: 'foreign' }))
    ).toMatchObject({ ok: false, error: { code: 'work_forbidden' } });
    expect(await list()).toMatchObject({ ok: true, result: { items: [] } });
  });

  it('preserves independent acceptance, rework, review and final confirmation', async () => {
    let work = mutation(await create());
    expect(await command('observer', work, 'accept')).toMatchObject({
      ok: false,
      error: { code: 'work_forbidden' }
    });
    work = mutation(await command('producer', work, 'accept'));
    work = mutation(await command('producer', work, 'submit', { summary: 'Draft' }));
    expect(await command('owner', work, 'complete')).toMatchObject({
      ok: false,
      error: { code: 'work_conflict' }
    });
    work = mutation(
      await command('reviewer', work, 'review', {
        submissionVersion: work.version,
        decision: 'request_changes',
        reason: 'Add sources'
      })
    );
    expect(work.status).toBe('changes_requested');
    work = mutation(await command('producer', work, 'submit', { summary: 'Sources added' }));
    work = mutation(
      await command('reviewer', work, 'review', {
        submissionVersion: work.version,
        decision: 'approve',
        reason: 'Verified'
      })
    );
    work = mutation(await command('owner', work, 'complete'));
    expect(work.status).toBe('completed');
    expect(await command('owner', work, 'cancel', { reason: 'late' })).toMatchObject({
      ok: false,
      error: { code: 'work_conflict' }
    });
  });

  it('replays lost responses after host reconstruction and keeps correlation separate from idempotency', async () => {
    const original = await create();
    const work = mutation(original);
    await command('producer', work, 'accept');
    await getHarness().restart();
    const replay = await send(
      'owner',
      envelope('work.create', getHarness().createBody, { requestId: 'retry-correlation' })
    );
    expect(replay).toMatchObject({
      ok: true,
      requestId: 'retry-correlation',
      result: { duplicate: true, work }
    });
    expect(
      await send('owner', envelope('work.create', { ...getHarness().createBody, title: 'changed' }))
    ).toMatchObject({ ok: false, error: { code: 'work_conflict' } });
    expect(await list()).toMatchObject({
      ok: true,
      result: { items: [{ id: work.id, status: 'active', version: 2 }] }
    });
  });

  it('allows only one concurrent handoff and requires acceptance by the new participant', async () => {
    const work = mutation(await create());
    const results = await Promise.all(
      ['handoff-a', 'handoff-b'].map((requestKey) =>
        command('owner', work, 'handoff', {
          requestKey,
          assigneeId: getHarness().replacementId,
          reason: 'Reassign'
        })
      )
    );
    expect(results.filter((result) => result.ok)).toHaveLength(1);
    expect(results.find((result) => !result.ok)).toMatchObject({
      error: { code: 'work_conflict' }
    });
    const reassigned = mutation(results.find((result) => result.ok)!);
    expect(reassigned.status).toBe('offered');
    expect(await command('producer', reassigned, 'accept')).toMatchObject({
      ok: false,
      error: { code: 'work_forbidden' }
    });
    expect(mutation(await command('replacement', reassigned, 'accept')).status).toBe('active');
  });

  it('rechecks membership before replaying receipts', async () => {
    const work = mutation(await create());
    await command('producer', work, 'accept');
    await getHarness().revokeProducer();
    await getHarness().restart();
    expect(await command('producer', work, 'accept')).toMatchObject({
      ok: false,
      error: { code: 'work_forbidden' }
    });
  });

  it('uses exclusive keyset cursors without silently truncating a task list', async () => {
    await create();
    await send(
      'owner',
      envelope('work.create', { ...getHarness().createBody, requestKey: 'second-task' })
    );
    const seen: string[] = [];
    let afterId: string | null = null;
    for (let i = 0; i < 3; i++) {
      const page = await send('owner', envelope('work.list', { afterId, limit: 1 }));
      if (!page.ok || page.result.method !== 'work.list') throw new Error('Expected page');
      seen.push(...page.result.items.map((work) => work.id));
      afterId = page.result.nextCursor;
      if (!afterId) break;
    }
    expect(seen).toHaveLength(2);
    expect(new Set(seen).size).toBe(2);
    expect(afterId).toBeNull();
  });
}
