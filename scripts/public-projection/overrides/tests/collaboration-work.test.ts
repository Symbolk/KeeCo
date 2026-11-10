/**
 * Historical WorkItem regression coverage. Product WorkItem support retired on 2026-10-06.
 * Retained for legacy data/behavior compatibility; this is not a Session
 * WorkItem API or evidence of current product support. See
 * docs/runtime/WORK-ITEM-RETIREMENT.md.
 */
import { randomBytes } from 'node:crypto';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { Pool } from 'pg';
import { newEntityId } from '@keeco/ids';
import { loadConfig } from '@keeco/config';
import { createPool, migrate } from '@keeco/storage';
import { boundedTestDatabase, dropTestSchema } from './helpers/bounded-test-database.js';
import {
  CollaborationWorkService,
  InMemoryCollaborationStore,
  PgCollaborationStore,
  type CollaborationStore
} from './helpers/retired-collaboration/index.js';
import { workFixture } from './helpers/collaboration-work.js';

for (const backend of ['memory', 'postgres'] as const) {
  const suite =
    backend === 'postgres' && !existsSync('.local/test-database.yaml') ? describe.skip : describe;
  suite(`collaboration work lifecycle (${backend})`, () => {
    let store: CollaborationStore;
    let pool: Pool | undefined;
    const schema = `work_${randomBytes(8).toString('hex')}`;
    let f: Awaited<ReturnType<typeof workFixture>>;
    beforeAll(async () => {
      if (backend === 'postgres') {
        const config = await loadConfig('.local/test-database.yaml');
        if (!config.database) throw new Error('PostgreSQL required');
        pool = createPool(boundedTestDatabase(config.database, schema), () => {});
        // Historical WorkItem writers ended at 0203; current retirement is
        // verified by collaboration-retirement.pg, not this legacy lifecycle.
        await migrate(pool, resolve('migrations'), schema, { throughVersion: '0202' });
      }
    });
    beforeEach(async () => {
      store = pool ? new PgCollaborationStore(pool) : new InMemoryCollaborationStore();
      f = await workFixture(store);
    });
    afterAll(async () => {
      if (pool) {
        try {
          await dropTestSchema(pool, schema);
        } finally {
          await pool.end();
        }
      }
    });
    const command = (who: string, workId: string, version: number, action: string, extra = {}) =>
      f.service.command(f.actor(who), f.id, workId, {
        requestKey: `${workId}-${action}-${version}`,
        expectedVersion: version,
        action,
        ...extra
      });

    it('separates producer, reviewer and coordinator through rework and final confirmation', async () => {
      const { work } = await f.create();
      await expect(command('observer', work.id, 1, 'accept')).rejects.toThrow('work_forbidden');
      expect((await command('producer', work.id, 1, 'accept')).work.status).toBe('active');
      const submitted = (
        await command('producer', work.id, 2, 'submit', { summary: 'First draft' })
      ).work;
      await expect(
        command('producer', work.id, 3, 'review', {
          submissionVersion: 3,
          decision: 'approve',
          reason: 'self'
        })
      ).rejects.toThrow('work_forbidden');
      await expect(
        command('reviewer', work.id, 3, 'review', {
          submissionVersion: 2,
          decision: 'approve',
          reason: 'stale'
        })
      ).rejects.toThrow('work_conflict');
      expect(submitted.submission?.version).toBe(3);
      await command('reviewer', work.id, 3, 'review', {
        submissionVersion: 3,
        decision: 'request_changes',
        reason: 'Need sources'
      });
      await command('producer', work.id, 4, 'submit', { summary: 'Sources added' });
      await command('reviewer', work.id, 5, 'review', {
        submissionVersion: 5,
        decision: 'approve',
        reason: 'Verified'
      });
      await expect(command('producer', work.id, 6, 'complete')).rejects.toThrow('work_forbidden');
      expect((await command('owner', work.id, 6, 'complete')).work).toMatchObject({
        status: 'completed',
        version: 7,
        review: { submissionVersion: 5 }
      });
      await expect(command('owner', work.id, 7, 'cancel', { reason: 'late' })).rejects.toThrow(
        'work_conflict'
      );
      const events = (await store.listEvents(f.id, 0, 100)).events.filter((event) =>
        event.type.startsWith('work.')
      );
      expect(events.map((event) => event.type)).toEqual([
        'work.created',
        'work.accept',
        'work.submit',
        'work.review',
        'work.submit',
        'work.review',
        'work.complete'
      ]);
      expect(events.map((event) => event.payload['version'])).toEqual([1, 2, 3, 4, 5, 6, 7]);
    });

    it('replays original receipts after reconstruction and rejects a reused key with changed content', async () => {
      const first = await f.create();
      await command('producer', first.work.id, 1, 'accept');
      const restarted = new CollaborationWorkService(pool ? new PgCollaborationStore(pool) : store);
      expect(await restarted.create(f.actor('owner'), f.id, f.createBody)).toEqual({
        duplicate: true,
        work: first.work
      });
      await expect(
        restarted.create(f.actor('owner'), f.id, { ...f.createBody, title: 'Different' })
      ).rejects.toThrow('work_conflict');
      const calls = await Promise.all([
        restarted.command(f.actor('producer'), f.id, first.work.id, {
          action: 'submit',
          requestKey: 'same',
          expectedVersion: 2,
          summary: 'same'
        }),
        f.service.command(f.actor('producer'), f.id, first.work.id, {
          action: 'submit',
          requestKey: 'same',
          expectedVersion: 2,
          summary: 'same'
        })
      ]);
      expect(calls.filter((call) => call.duplicate)).toHaveLength(1);
      expect(calls[0]!.work).toEqual(calls[1]!.work);
      expect(
        (await store.listEvents(f.id, 0, 100)).events.filter((e) => e.type === 'work.submit')
      ).toHaveLength(1);
    });

    it('allows only one of two contending handoffs and requires the new owner to accept', async () => {
      const { work } = await f.create();
      await command('producer', work.id, 1, 'accept');
      const other = new CollaborationWorkService(pool ? new PgCollaborationStore(pool) : store);
      const outcomes = await Promise.allSettled([
        command('owner', work.id, 2, 'handoff', { assigneeId: f.replacementId, reason: 'Replace' }),
        other.command(f.actor('owner'), f.id, work.id, {
          requestKey: 'other-key',
          expectedVersion: 2,
          action: 'handoff',
          assigneeId: f.replacementId,
          reason: 'Concurrent'
        })
      ]);
      expect(outcomes.filter((outcome) => outcome.status === 'fulfilled')).toHaveLength(1);
      await expect(
        command('producer', work.id, 3, 'submit', { summary: 'late result' })
      ).rejects.toThrow('work_forbidden');
      await expect(
        command('replacement', work.id, 3, 'submit', { summary: 'premature' })
      ).rejects.toThrow('work_conflict');
      expect((await command('replacement', work.id, 3, 'accept')).work.assigneeId).toBe(
        f.replacementId
      );
    });

    it('requires invitation acceptance, rejects cross-scope reads and rechecks revoked callers on replay', async () => {
      const invited = await f.add('invited', 'contributor', false);
      await expect(f.create({ assigneeId: invited })).rejects.toThrow('work_forbidden');
      await expect(f.service.list(f.actor('invited'), f.id)).rejects.toThrow('work_forbidden');
      await f.service.acceptParticipation(f.actor('invited'), f.id);
      await f.service.acceptParticipation(f.actor('invited'), f.id);
      const first = await f.create({ assigneeId: invited });
      await expect(
        f.service.list({ ...f.actor('owner'), tenantId: 'foreign' }, f.id)
      ).rejects.toThrow('work_forbidden');
      await expect(
        f.service.list({ ...f.actor('owner'), workspaceId: 'foreign' }, f.id)
      ).rejects.toThrow('work_forbidden');
      await store.removeParticipant({
        collaborationId: f.id,
        principalType: 'human',
        principalId: 'owner',
        actorType: 'service',
        actorId: 'admin',
        now: new Date()
      });
      await expect(f.create({ assigneeId: invited })).rejects.toThrow('work_forbidden');
      await expect(f.service.acceptParticipation(f.actor('owner'), f.id)).rejects.toThrow(
        'work_forbidden'
      );
      expect(first.work.status).toBe('offered');
      expect(
        (await store.listEvents(f.id, 0, 100)).events.filter(
          (e) => e.type === 'participant.accepted' && e.payload['principalId'] === 'invited'
        )
      ).toHaveLength(1);
    });

    it('blocks pending dependencies and rejects foreign ones without widening membership', async () => {
      const parent = (await f.create()).work;
      const dependent = (await f.create({ requestKey: 'dependent', dependencyIds: [parent.id] }))
        .work;
      await expect(command('producer', dependent.id, 1, 'accept')).rejects.toThrow(
        'work_dependency_pending'
      );
      await command('producer', parent.id, 1, 'accept');
      await command('producer', parent.id, 2, 'submit', { summary: 'done' });
      await command('reviewer', parent.id, 3, 'review', {
        submissionVersion: 3,
        decision: 'approve',
        reason: 'ok'
      });
      await command('owner', parent.id, 4, 'complete');
      await command('producer', dependent.id, 1, 'accept');
      const foreign = await workFixture(store);
      // Same user belongs to two spaces: resolve the membership of this collaboration.
      const foreignWork = await foreign.create();
      await expect(
        f.create({ requestKey: 'foreign-dep', dependencyIds: [foreignWork.work.id] })
      ).rejects.toThrow('work_not_found');
    });

    it('replaces a revoked reviewer and invalidates their earlier approval', async () => {
      const { work } = await f.create();
      await command('producer', work.id, 1, 'accept');
      await command('producer', work.id, 2, 'submit', { summary: 'report' });
      await command('reviewer', work.id, 3, 'review', {
        submissionVersion: 3,
        decision: 'approve',
        reason: 'ok'
      });
      await store.removeParticipant({
        collaborationId: f.id,
        principalType: 'human',
        principalId: 'reviewer',
        actorType: 'human',
        actorId: 'owner',
        now: new Date()
      });
      await expect(command('owner', work.id, 4, 'complete')).rejects.toThrow('work_forbidden');
      const replaced = await command('owner', work.id, 4, 'replace_reviewer', {
        reviewerId: f.reviewer2Id,
        reason: 'Member left'
      });
      expect(replaced.work).toMatchObject({ status: 'submitted', review: null });
      await command('reviewer2', work.id, 5, 'review', {
        submissionVersion: 3,
        decision: 'approve',
        reason: 'Rechecked'
      });
      await command('owner', work.id, 6, 'complete');
    });

    it('requires explicit reassignment after the producer leaves and rejoins', async () => {
      const { work } = await f.create();
      await command('producer', work.id, 1, 'accept');
      await store.removeParticipant({
        collaborationId: f.id,
        principalType: 'human',
        principalId: 'producer',
        actorType: 'human',
        actorId: 'owner',
        now: new Date()
      });
      await f.add('producer', 'contributor');
      await expect(
        command('producer', work.id, 2, 'submit', { summary: 'stale assignment' })
      ).rejects.toThrow('work_forbidden');
      await expect(
        command('producer', work.id, 2, 'handoff', {
          assigneeId: f.replacementId,
          reason: 'stale assignment'
        })
      ).rejects.toThrow('work_forbidden');
      await command('owner', work.id, 2, 'handoff', {
        assigneeId: f.assigneeId,
        reason: 'Reassign after rejoining'
      });
      await command('producer', work.id, 3, 'accept');
      expect(
        (await command('producer', work.id, 4, 'submit', { summary: 'new work' })).work.status
      ).toBe('submitted');
    });

    it('does not revive a revoked approval when the same reviewer rejoins', async () => {
      const { work } = await f.create();
      await command('producer', work.id, 1, 'accept');
      await command('producer', work.id, 2, 'submit', { summary: 'report' });
      await command('reviewer', work.id, 3, 'review', {
        submissionVersion: 3,
        decision: 'approve',
        reason: 'ok'
      });
      await store.removeParticipant({
        collaborationId: f.id,
        principalType: 'human',
        principalId: 'reviewer',
        actorType: 'human',
        actorId: 'owner',
        now: new Date()
      });
      expect(await f.add('reviewer', 'reviewer')).toBe(f.reviewerId);
      await expect(command('owner', work.id, 4, 'complete')).rejects.toThrow('work_forbidden');
      const refreshed = await command('owner', work.id, 4, 'replace_reviewer', {
        reviewerId: f.reviewerId,
        reason: 'New membership, re-review'
      });
      expect(refreshed.work.reviewerMembershipVersion).toBeGreaterThan(
        work.reviewerMembershipVersion
      );
      await command('reviewer', work.id, 5, 'review', {
        submissionVersion: 3,
        decision: 'approve',
        reason: 'Reviewed again'
      });
      expect((await command('owner', work.id, 6, 'complete')).work.status).toBe('completed');
    });

    it('validates exact settled Agent run evidence and leaves the execution ledger unchanged', async () => {
      const { work } = await f.create();
      await command('producer', work.id, 1, 'accept');
      const runId = newEntityId();
      await store.createOuterRun({
        runId,
        collaborationId: f.id,
        scope: f.scope,
        requestKey: 'evidence',
        requestDigest: 'evidence',
        maxAttempts: 1,
        prompt: 'Agent result',
        now: new Date()
      });
      await expect(
        command('producer', work.id, 2, 'submit', {
          summary: 'not settled',
          evidence: { runId, version: 1 }
        })
      ).rejects.toThrow('work_evidence_invalid');
      await store.updateOuterRun(runId, 0, { status: 'planning' }, new Date());
      await store.updateOuterRun(runId, 1, { status: 'queued' }, new Date());
      await store.updateOuterRun(runId, 2, { status: 'succeeded' }, new Date());
      await expect(
        command('producer', work.id, 2, 'submit', {
          summary: 'stale',
          evidence: { runId, version: 2 }
        })
      ).rejects.toThrow('work_evidence_invalid');
      const result = await command('producer', work.id, 2, 'submit', {
        summary: 'Reviewed Agent output',
        evidence: { runId, version: 3 }
      });
      expect(result.work.submission?.evidence).toEqual({ runId, version: 3 });
      expect((await store.getOuterRun(runId))?.version).toBe(3);
    });

    if (backend === 'postgres')
      it('rolls back state and receipt when the shared event append fails', async () => {
        const { work } = await f.create();
        await pool!.query(
          `CREATE FUNCTION reject_work_event() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF NEW.type = 'work.accept' THEN RAISE EXCEPTION 'injected event failure'; END IF; RETURN NEW; END $$`
        );
        await pool!.query(
          'CREATE TRIGGER reject_work BEFORE INSERT ON collaboration_events FOR EACH ROW EXECUTE FUNCTION reject_work_event()'
        );
        try {
          await expect(command('producer', work.id, 1, 'accept')).rejects.toThrow(
            'injected event failure'
          );
          expect((await f.service.list(f.actor('owner'), f.id))[0]?.version).toBe(1);
          expect(
            (
              await pool!.query(
                'SELECT * FROM collaboration_work_receipts WHERE collaboration_id=$1 AND actor_id=$2',
                [f.id, 'producer']
              )
            ).rowCount
          ).toBe(0);
        } finally {
          await pool!.query('DROP TRIGGER reject_work ON collaboration_events');
          await pool!.query('DROP FUNCTION reject_work_event()');
        }
        expect((await command('producer', work.id, 1, 'accept')).work.status).toBe('active');
      });
  });
}
