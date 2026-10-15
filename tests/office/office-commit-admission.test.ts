import { afterEach, describe, expect, test, vi } from 'vitest';
import { InMemoryDocumentStore } from '../../packages/document/src/memory.js';
import { OfficeService, type OfficeServiceOptions } from '../../packages/office/src/service.js';
import { ComputeHost } from '../../packages/office/src/worker-host.js';

const actor = { tenantId: 'tenant', userId: 'alice' };
const services: OfficeService[] = [];
afterEach(async () => {
  await Promise.all(services.splice(0).map((service) => service.close()));
});

function gate() {
  let release!: () => void;
  const promise = new Promise<void>((resolve) => {
    release = resolve;
  });
  return { promise, release };
}

async function fixture() {
  const store = new InMemoryDocumentStore();
  const host = new ComputeHost();
  let afterCompute: (() => Promise<void>) | undefined;
  let allowed = true;
  const notice = vi.fn(async () => {});
  const compute: OfficeServiceOptions['compute'] = async (job, signal) => {
    const result = (await host.run(job, signal)) as Awaited<
      ReturnType<OfficeServiceOptions['compute']>
    >;
    if (job.operation === 'apply') await afterCompute?.();
    return result;
  };
  Object.assign(compute, { dispose: () => host.dispose() });
  const service = new OfficeService({
    store,
    compute,
    attachments: {
      read: async () => {
        throw new Error('not used');
      },
      publish: async (_actor, id, name) => ({ id, name })
    },
    installationAuthorizer: { authorize: async () => allowed },
    onHumanVersionCommitted: notice
  });
  services.push(service);
  const created = (await service.invoke(
    actor,
    'create',
    JSON.stringify({ format: 'xlsx', title: 'Budget' }),
    'create'
  )) as {
    documentId: string;
    version: number;
    digest: string;
    metadata: { sheets: Array<{ sheetId: string }> };
  };
  const inspected = (await service.invoke(
    actor,
    'inspect',
    JSON.stringify({ documentId: created.documentId }),
    ''
  )) as typeof created;
  const sheetId = inspected.metadata.sheets[0]!.sheetId;
  const edit = (value: number, base = created) => ({
    documentId: created.documentId,
    baseVersion: base.version,
    baseDigest: base.digest,
    commands: [{ type: 'setTableCell', sheetId, cell: 'A1', number: value }]
  });
  const head = () => store.readDocument(actor, created.documentId, 0);
  return {
    service,
    store,
    created,
    edit,
    head,
    notice,
    pause: (hook: () => Promise<void>) => {
      afterCompute = hook;
    },
    revoke: () => {
      allowed = false;
    }
  };
}

describe('Office Document commit admission (V-05/11, REL-02/06)', () => {
  test('AI reads 240, human saves 245, old AI 260 is refused under the write lock', async () => {
    const f = await fixture();
    const baseline = (await f.service.invoke(
      actor,
      'transact',
      JSON.stringify(f.edit(240)),
      'seed'
    )) as typeof f.created;
    const newer = (await f.service.invoke(
      actor,
      'transact',
      JSON.stringify(f.edit(245, baseline)),
      'human'
    )) as typeof f.created;
    await expect(
      f.service.invoke(actor, 'transact', JSON.stringify(f.edit(260, baseline)), 'ai')
    ).rejects.toMatchObject({ code: 'version_conflict' });
    expect((await f.head()).digest).toBe(newer.digest);
    expect((await f.head()).version).toBe(newer.version);
    await expect(f.store.readReceipt(actor, f.created.documentId, 'ai')).rejects.toMatchObject({
      code: 'document_not_found'
    });
  });

  test('a queued cancelled call never computes or writes when the lock becomes available', async () => {
    const f = await fixture();
    const entered = gate();
    const resume = gate();
    let calls = 0;
    f.pause(async () => {
      calls++;
      entered.release();
      await resume.promise;
    });
    const first = f.service.invoke(actor, 'transact', JSON.stringify(f.edit(240)), 'first');
    await entered.promise;
    const controller = new AbortController();
    const second = f.service.invokeWithContext(
      {
        actor,
        installationId: 'local',
        callId: 'second',
        turnId: 'turn',
        source: 'human',
        signal: controller.signal
      },
      'transact',
      JSON.stringify(f.edit(260)),
      'second'
    );
    const refused = expect(second).rejects.toMatchObject({ code: 'compute_unavailable' });
    controller.abort();
    resume.release();
    await first;
    await refused;
    expect(calls).toBe(1);
    expect((await f.head()).version).toBe(2);
  });

  test('an engine that returns a candidate after cancellation cannot commit it', async () => {
    const f = await fixture();
    const controller = new AbortController();
    f.pause(async () => {
      controller.abort();
    });
    await expect(
      f.service.invokeWithContext(
        {
          actor,
          installationId: 'local',
          callId: 'late',
          turnId: 'turn',
          source: 'human',
          signal: controller.signal
        },
        'transact',
        JSON.stringify(f.edit(260)),
        'late'
      )
    ).rejects.toMatchObject({ code: 'compute_unavailable' });
    expect((await f.head()).version).toBe(1);
    await expect(f.store.readReceipt(actor, f.created.documentId, 'late')).rejects.toMatchObject({
      code: 'document_not_found'
    });
  });

  test('permission revoked during candidate computation prevents the commit', async () => {
    const f = await fixture();
    f.pause(async () => {
      f.revoke();
    });
    await expect(
      f.service.invoke(actor, 'transact', JSON.stringify(f.edit(260)), 'revoked')
    ).rejects.toMatchObject({ code: 'permission_denied' });
    expect((await f.head()).version).toBe(1);
    expect(f.notice).not.toHaveBeenCalled();
  });

  test.each(['transact', 'propose', 'undo'] as const)(
    '%s refuses half or invalid baselines before any write',
    async (operation) => {
      const f = await fixture();
      const args = f.edit(260);
      await expect(
        f.service.invoke(
          actor,
          operation,
          JSON.stringify({ ...args, baseDigest: undefined }),
          'half'
        )
      ).rejects.toMatchObject({ code: 'invalid_request' });
      await expect(
        f.service.invoke(
          actor,
          operation,
          JSON.stringify({ ...args, baseDigest: 'z'.repeat(64) }),
          'bad'
        )
      ).rejects.toMatchObject({ code: 'invalid_request' });
      expect((await f.head()).version).toBe(1);
    }
  );

  test('no-change transact and accepted proposal persist receipts without new content versions', async () => {
    const f = await fixture();
    const baseline = (await f.service.invoke(
      actor,
      'transact',
      JSON.stringify(f.edit(240)),
      'seed'
    )) as typeof f.created;
    f.notice.mockClear();
    const unchanged = (await f.service.invoke(
      actor,
      'transact',
      JSON.stringify(f.edit(240, baseline)),
      'noop'
    )) as typeof f.created & { noChange: boolean };
    expect(unchanged).toMatchObject({
      version: baseline.version,
      digest: baseline.digest,
      noChange: true
    });
    const proposal = (await f.service.invoke(
      actor,
      'propose',
      JSON.stringify(f.edit(240, baseline)),
      'preview'
    )) as { proposalId: string; proposalDigest: string };
    const args = {
      documentId: baseline.documentId,
      proposalId: proposal.proposalId,
      proposalDigest: proposal.proposalDigest
    };
    expect(await f.service.invoke(actor, 'confirm', JSON.stringify(args), 'confirm')).toMatchObject(
      { version: baseline.version, noChange: true, status: 'committed' }
    );
    expect((await f.head()).version).toBe(baseline.version);
    expect(f.notice).not.toHaveBeenCalled();
    expect(
      (await f.store.readProposal(actor, baseline.documentId, proposal.proposalId)).status
    ).toBe('committed');
    await expect(
      f.service.invoke(actor, 'reject', JSON.stringify(args), 'reject')
    ).rejects.toMatchObject({ code: 'version_conflict' });
    expect(
      await f.service.invoke(actor, 'transact', JSON.stringify(f.edit(240, baseline)), 'noop')
    ).toMatchObject({ noChange: true, version: baseline.version });
  });

  // OFFICE-FIX-01: a content write without an explicit baseline used to be
  // admitted (the CAS check only ran when a baseline was provided). The
  // reproduction: commit v2 legally, then write 260 with no baseline fields
  // at all — it succeeded as v3, silently over whatever the editor missed.
  test('transact and compose without a full baseline are refused before any write (OFFICE-FIX-01)', async () => {
    const f = await fixture();
    const baseline = (await f.service.invoke(
      actor,
      'transact',
      JSON.stringify(f.edit(245)),
      'seed'
    )) as typeof f.created;
    const refused = async (
      body: Record<string, unknown>,
      key: string,
      code: string
    ): Promise<void> => {
      await expect(
        f.service.invoke(actor, 'transact', JSON.stringify(body), key)
      ).rejects.toMatchObject({ code });
      // Nothing moved: same version, same digest, no receipt for the refused key.
      const head = await f.head();
      expect(head.version).toBe(baseline.version);
      expect(head.digest).toBe(baseline.digest);
      await expect(f.store.readReceipt(actor, baseline.documentId, key)).rejects.toMatchObject({
        code: 'document_not_found'
      });
    };
    const { baseVersion: _v, baseDigest: _d, ...bare } = f.edit(260, baseline);
    await refused(bare, 'omit-both', 'invalid_request');
    await refused({ ...bare, baseVersion: baseline.version }, 'version-only', 'invalid_request');
    await refused({ ...bare, baseDigest: baseline.digest }, 'digest-only', 'invalid_request');
    await refused(
      { ...bare, baseVersion: baseline.version, baseDigest: 'a'.repeat(64) },
      'wrong-digest',
      'version_conflict'
    );
    await expect(
      f.service.invoke(
        actor,
        'compose',
        JSON.stringify({ documentId: baseline.documentId, plan: { kind: 'docx', title: 'x' } }),
        'compose-bare'
      )
    ).rejects.toMatchObject({ code: 'invalid_request' });
    expect((await f.head()).version).toBe(baseline.version);
    // Model-sourced calls are held to the same contract: the AI direct-write
    // path cannot skip the baseline either.
    await expect(
      f.service.invokeWithContext(
        {
          actor,
          installationId: 'local',
          callId: 'model-omit',
          turnId: 'turn',
          source: 'model'
        },
        'transact',
        JSON.stringify(bare),
        'model-omit'
      )
    ).rejects.toMatchObject({ code: 'invalid_request' });
    // The correct baseline still commits exactly once.
    const committed = (await f.service.invoke(
      actor,
      'transact',
      JSON.stringify(f.edit(260, baseline)),
      'legal'
    )) as typeof f.created;
    expect(committed.version).toBe(baseline.version + 1);
    expect((await f.head()).version).toBe(committed.version);
  });

  // OFFICE-FIX-01 acceptance: two proposals adopted around the same base —
  // the legal one commits; the stale one keeps its draft and surfaces a
  // conflict until the confirmer re-inspects and passes the current baseline.
  test('concurrent proposal adoption: one commits, the stale one conflicts until re-based explicitly', async () => {
    const f = await fixture();
    const baseline = (await f.service.invoke(
      actor,
      'transact',
      JSON.stringify(f.edit(240)),
      'seed'
    )) as typeof f.created;
    const propose = (value: number, key: string) =>
      f.service.invoke(actor, 'propose', JSON.stringify(f.edit(value, baseline)), key) as Promise<{
        proposalId: string;
        proposalDigest: string;
      }>;
    const first = await propose(111, 'propose-1');
    const second = await propose(222, 'propose-2');
    const confirmArgs = (proposal: { proposalId: string; proposalDigest: string }) => ({
      documentId: baseline.documentId,
      proposalId: proposal.proposalId,
      proposalDigest: proposal.proposalDigest
    });
    // Fresh proposal: the proposal itself pins the base; it commits.
    const adopted = (await f.service.invoke(
      actor,
      'confirm',
      JSON.stringify(confirmArgs(first)),
      'confirm-1'
    )) as typeof f.created;
    expect(adopted.version).toBe(baseline.version + 1);
    // The second proposal is now stale. Confirming it without the current
    // baseline is a conflict, the proposal stays pending as the preserved
    // draft, and the committed revision is untouched.
    await expect(
      f.service.invoke(actor, 'confirm', JSON.stringify(confirmArgs(second)), 'confirm-2')
    ).rejects.toMatchObject({ code: 'version_conflict' });
    expect((await f.store.readProposal(actor, baseline.documentId, second.proposalId)).status).toBe(
      'pending'
    );
    expect((await f.head()).version).toBe(adopted.version);
    expect((await f.head()).digest).toBe(adopted.digest);
    // Explicit re-base consent: the confirmer re-inspected (current baseline
    // in hand) and accepts replaying the stale candidate onto the moved head.
    const rebased = (await f.service.invoke(
      actor,
      'confirm',
      JSON.stringify({
        ...confirmArgs(second),
        baseVersion: adopted.version,
        baseDigest: adopted.digest
      }),
      'confirm-2-rebased'
    )) as typeof f.created;
    expect(rebased.version).toBe(adopted.version + 1);
    expect((await f.store.readProposal(actor, baseline.documentId, second.proposalId)).status).toBe(
      'committed'
    );
  });
});
