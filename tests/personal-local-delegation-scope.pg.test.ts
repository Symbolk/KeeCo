/**
 * EC-06a execution-scope seam regression (A05 static finding, 2026-10-18).
 *
 * The delegation row's `executionScope` is a durable ROUTING fact: NULL (or
 * this node's own scope) means the local pump owns dispatch; a remote scope
 * means the target-side inbox owns it and the local pump must skip the row.
 * A store twin that drops the fact does not fail loudly — it makes a
 * remote-owned row indistinguishable from local work, so the cloud node can
 * converge a delegation meant for another device.
 *
 * What this suite pins, on BOTH twins (memory and real PG, same fixture):
 *
 * - a created remote row reads back its channel through `getDelegation` and
 *   `listDelegations` (the exact seam the local pump and the product read
 *   view use);
 * - a local row stays this node's own (NULL on memory; the PG default
 *   resolves the connection scope, which is also "mine");
 * - an explicit replay NAMING ANOTHER CHANNEL is an identity conflict, while
 *   a same-channel replay stays idempotent.
 *
 * WRITTEN, NOT RUN — the PG half skips silently unless
 * `.local/test-database.yaml` exists (same idiom as the store-parity suite).
 */
import { existsSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { CreateDelegationInput } from '@keeco/session';
import { fixture, owner, scope } from './helpers/session-question-fixture.js';

type Harness = Awaited<ReturnType<typeof fixture>>;

const delegationInput = (h: Harness, id: string): CreateDelegationInput => ({
  delegationId: id,
  parentRunId: h.sourceRunId,
  kind: 'task',
  taskPrompt: id,
  resultSchema: { type: 'string' },
  context: { taskPrompt: id, inputs: {} },
  recoveryCapability: null,
  depth: 1,
  resourceKeys: [],
  waitFor: [],
  createdByType: 'human',
  createdById: owner.id,
  authorityCeiling: scope,
  now: h.now()
});

for (const pg of [false, true]) {
  const suite = pg && !existsSync('.local/test-database.yaml') ? describe.skip : describe;
  const twin = pg ? 'PG' : 'memory';
  suite(`${twin} delegation store: executionScope round-trip`, () => {
    it('persists a remote channel and never reads it back as local', async () => {
      const h = await fixture(pg);
      await h.store.createDelegation(scope, h.sessionId, {
        ...delegationInput(h, 'remote'),
        executionScope: 'cloud:tenant-b'
      });
      const row = await h.store.getDelegation(scope, h.sessionId, 'remote');
      expect(row?.executionScope).toBe('cloud:tenant-b');
      const listed = (await h.store.listDelegations(scope, h.sessionId)).find(
        (delegation) => delegation.id === 'remote'
      );
      expect(listed?.executionScope).toBe('cloud:tenant-b');
    });

    it('keeps a local row on this node (never a remote channel)', async () => {
      const h = await fixture(pg);
      await h.store.createDelegation(scope, h.sessionId, delegationInput(h, 'local'));
      const row = await h.store.getDelegation(scope, h.sessionId, 'local');
      // Memory stores NULL; PG resolves the row to the connection's own
      // scope (the column default's expression) — both mean "this node".
      const ownScope = pg
        ? (
            await h.pool!.query<{ scope: string | null }>(
              `SELECT NULLIF(current_setting('keeco.execution_scope', true), '') AS scope`
            )
          ).rows[0]!.scope
        : null;
      expect(row?.executionScope ?? null).toBe(ownScope ?? null);
      expect(row?.executionScope ?? null).not.toBe('cloud:tenant-b');
    });

    it('refuses a replay that names a different channel, keeps same-channel replay idempotent', async () => {
      const h = await fixture(pg);
      await h.store.createDelegation(scope, h.sessionId, {
        ...delegationInput(h, 'x'),
        executionScope: 'cloud:tenant-b'
      });
      await expect(
        h.store.createDelegation(scope, h.sessionId, {
          ...delegationInput(h, 'x'),
          executionScope: 'device:dev-9'
        })
      ).rejects.toMatchObject({ code: 'delegation_identity_conflict' });
      expect(
        await h.store.createDelegation(scope, h.sessionId, {
          ...delegationInput(h, 'x'),
          executionScope: 'cloud:tenant-b'
        })
      ).toEqual({ outcome: 'replay' });
    });
  });
}
