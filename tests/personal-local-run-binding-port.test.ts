import { mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { beforeEach, afterEach, describe, expect, it } from 'vitest';
import { SqliteDatabase } from '@keeco/storage';
// Pending A01 export requests (same note as the other personal-local
// suites): deep-src imports until the sessions service index exports land.
import {
  SqliteSessionStore,
  type SessionRunBindingRequest
} from '../packages/plugins/src/modules/sessions/service/src/sqlite.js';
import { SqliteSessionDelegationStore } from '../packages/plugins/src/modules/sessions/service/src/delegation-sqlite.js';
import { SqliteRunBindingPort } from '../packages/plugins/src/modules/sessions/service/src/delegation-run-binding-port-sqlite.js';
import { SessionError } from '../packages/plugins/src/modules/sessions/service/src/domain.js';
import { SqliteRunStore } from '../packages/agent-runtime/src/store/sqlite.js';

const T0 = new Date();
const SCOPE = { tenantId: 'tenant-a' };

/**
 * A2: the REAL SessionRunBindingPort over the single-owner SQLite ledger —
 * every outcome back-checked against the PG twin (pg.ts bindSessionRun:
 * stamp-once sessionContext, no agent_runs.updated_at touch, unique-violation
 * → live_root_exists) and against the new agent-runtime v1 partial unique
 * index that actually enforces the one-live-root invariant. The consumer
 * integration cases run the port wired INTO SqliteSessionStore — the wiring
 * request 9 asks A01 to make in the composition.
 */
describe('sqlite run binding port (A2 real ledger)', () => {
  let directory: string;
  let database: SqliteDatabase;
  let port: SqliteRunBindingPort;
  let sessions: SqliteSessionStore;
  let clock: number;

  /** Strictly increasing ISO timestamps — lexicographic == chronological. */
  const tick = (): string => new Date(++clock).toISOString();

  const seedRun = async (input: {
    id: string;
    status?: string;
    runRole?: string | null;
    parentRunId?: string | null;
    sessionId?: string | null;
    sessionStopEpoch?: number | null;
    tenantId?: string;
    inputJson?: string;
  }): Promise<void> => {
    await database.query(
      `INSERT INTO agent_runs (id, tenant_id, workspace_id, authority, idempotency_key,
         idempotency_digest, status, input, budget, usage, lease_generation, barrier,
         driver_state, driver_version, created_at, updated_at,
         session_id, run_role, parent_run_id, session_stop_epoch)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
      [
        input.id,
        input.tenantId ?? 'tenant-a',
        'ws-1',
        'binding-port-test',
        `seed:${input.id}`,
        `digest:${input.id}`,
        input.status ?? 'running',
        input.inputJson ?? '{}',
        '{}',
        '{}',
        1,
        '{}',
        '{}',
        0,
        tick(),
        tick(),
        input.sessionId ?? null,
        input.runRole === undefined ? null : input.runRole,
        input.parentRunId ?? null,
        input.sessionStopEpoch ?? null
      ]
    );
  };

  const bindReq = (
    overrides: Partial<SessionRunBindingRequest> = {}
  ): SessionRunBindingRequest => ({
    tenantId: 'tenant-a',
    sessionId: 'sess_p',
    runId: 'run_x',
    runRole: 'root',
    parentRunId: null,
    sealedStrategy: null,
    stopEpoch: null,
    bindContext: {
      sessionId: 'sess_p',
      policyRevision: 3,
      digest: 'a'.repeat(64),
      sourceInputSeq: 2,
      sections: []
    },
    now: new Date(clock),
    ...overrides
  });

  const readRun = async (id: string) => {
    const row = (
      await database.query(
        `SELECT session_id, run_role, parent_run_id, sealed_strategy, session_stop_epoch,
           json_extract(input, '$.sessionContext') AS session_context FROM agent_runs
         WHERE id = ? AND tenant_id = 'tenant-a'`,
        [id]
      )
    ).rows[0] as
      | {
          session_id: string | null;
          run_role: string | null;
          parent_run_id: string | null;
          sealed_strategy: string | null;
          session_stop_epoch: number | null;
          session_context: string | null;
        }
      | undefined;
    if (!row) return null;
    return {
      sessionId: row.session_id,
      runRole: row.run_role,
      parentRunId: row.parent_run_id,
      sealedStrategy: row.sealed_strategy,
      stopEpoch: row.session_stop_epoch,
      sessionContext: row.session_context ? (JSON.parse(row.session_context) as unknown) : null
    };
  };

  beforeEach(async () => {
    directory = await mkdtemp(join(tmpdir(), 'keeco-binding-port-'));
    database = await SqliteDatabase.open(join(directory, 'ledger.db'));
    const realBinding = new SqliteRunBindingPort(database);
    sessions = new SqliteSessionStore(database, realBinding);
    await sessions.initialize();
    await sessions.createSession({
      sessionId: 'sess_p',
      tenantId: 'tenant-a',
      workspaceId: 'ws-1',
      ownerType: 'human',
      ownerId: 'user-owner',
      title: 'A2 binding suite',
      now: T0
    });
    // Sessions domain first, then the run ledger (T09 prepare-time order) —
    // the v1 DDL carries the one-live-root partial index this suite relies on.
    await new SqliteSessionDelegationStore(database).initialize();
    await SqliteRunStore.open(database);
    port = realBinding;
    clock = T0.getTime();
  });

  afterEach(async () => {
    await database.close();
    await rm(directory, { recursive: true, force: true });
  });

  it('binds an unbound run and stamps the bind-time sessionContext exactly once', async () => {
    await seedRun({ id: 'run_x' });
    expect(await port.bindSessionRun(bindReq())).toEqual({ outcome: 'bound' });
    const request = bindReq();
    expect(await readRun('run_x')).toEqual({
      sessionId: 'sess_p',
      runRole: 'root',
      parentRunId: null,
      sealedStrategy: null,
      stopEpoch: null,
      sessionContext: request.bindContext
    });
    // Re-binding the SAME session is idempotent — and never re-stamps.
    const second = await port.bindSessionRun(bindReq());
    expect(second).toEqual({ outcome: 'bound' });
    expect(await readRun('run_x')).toMatchObject({ sessionContext: request.bindContext });
  });

  it('stamps binding columns but never rewrites a submit-time sessionContext', async () => {
    const richContext = {
      sessionId: 'sess_p',
      policyRevision: 99,
      digest: 'ff'.repeat(32),
      sourceInputSeq: 11,
      sections: [{ kind: 'input', inputId: 'in_1' }]
    };
    await seedRun({ id: 'run_rich', inputJson: JSON.stringify({ sessionContext: richContext }) });

    expect(
      await port.bindSessionRun(
        bindReq({
          runId: 'run_rich',
          runRole: 'continuation',
          sealedStrategy: 'agent',
          stopEpoch: 4
        })
      )
    ).toEqual({ outcome: 'bound' });
    expect(await readRun('run_rich')).toEqual({
      sessionId: 'sess_p',
      runRole: 'continuation',
      parentRunId: null,
      sealedStrategy: 'agent',
      stopEpoch: 4,
      sessionContext: richContext
    });
  });

  it('refuses to steal a run already bound to another session', async () => {
    await seedRun({ id: 'run_other', sessionId: 'sess_other', runRole: 'root' });

    expect(await port.bindSessionRun(bindReq({ runId: 'run_other' }))).toEqual({
      outcome: 'run_already_bound',
      sessionId: 'sess_other'
    });
    expect(await readRun('run_other')).toMatchObject({ sessionId: 'sess_other', runRole: 'root' });
  });

  it('reports run_not_found for missing and cross-tenant runs', async () => {
    expect(await port.bindSessionRun(bindReq({ runId: 'run_missing' }))).toEqual({
      outcome: 'run_not_found'
    });
    await seedRun({ id: 'run_b', tenantId: 'tenant-b' });
    expect(await port.bindSessionRun(bindReq({ runId: 'run_b' }))).toEqual({
      outcome: 'run_not_found'
    });
  });

  it('enforces the one-live-root invariant through the partial index', async () => {
    // A live mainline root already holds the slot…
    await seedRun({ id: 'run_live', sessionId: 'sess_p', runRole: 'root', status: 'running' });
    await seedRun({ id: 'run_x' });

    expect(await port.bindSessionRun(bindReq())).toEqual({ outcome: 'live_root_exists' });
    expect(await readRun('run_x')).toMatchObject({ sessionId: null });

    // …children never compete for it.
    expect(await port.bindSessionRun(bindReq({ runRole: 'child' }))).toEqual({ outcome: 'bound' });

    // A continuation is the next root: it competes while the root is live…
    await seedRun({ id: 'run_cont' });
    expect(
      await port.bindSessionRun(bindReq({ runId: 'run_cont', runRole: 'continuation' }))
    ).toEqual({ outcome: 'live_root_exists' });
    expect(await readRun('run_cont')).toMatchObject({ sessionId: null });

    // …and binds once the previous mainline run goes terminal.
    await database.query(
      `UPDATE agent_runs SET status='succeeded', updated_at=? WHERE id='run_live'`,
      [tick()]
    );
    expect(
      await port.bindSessionRun(bindReq({ runId: 'run_cont', runRole: 'continuation' }))
    ).toEqual({ outcome: 'bound' });
  });

  it('maps every outcome through the consumer bindRun', async () => {
    await seedRun({ id: 'run_z' });
    const sessionBefore = (
      await database.query(`SELECT updated_at FROM sessions WHERE id='sess_p'`)
    ).rows[0] as { updated_at: number };
    const later = new Date(clock + 5_000);

    expect(
      await sessions.bindRun(SCOPE, { sessionId: 'sess_p', runId: 'run_z', runRole: 'root' }, later)
    ).toEqual({
      outcome: 'bound',
      runId: 'run_z'
    });
    // The CONSUMER owns the sessions.updated_at touch (pg.ts parity).
    const sessionAfter = (await database.query(`SELECT updated_at FROM sessions WHERE id='sess_p'`))
      .rows[0] as { updated_at: number };
    expect(sessionAfter.updated_at).toBe(later.getTime());
    expect(sessionAfter.updated_at).not.toBe(sessionBefore.updated_at);

    // Consumer taxonomy: missing run, foreign-bound run, missing session.
    await assertSessionError('run_not_bound', () =>
      sessions.bindRun(SCOPE, { sessionId: 'sess_p', runId: 'run_missing', runRole: 'root' }, later)
    );
    await seedRun({ id: 'run_foreign', sessionId: 'sess_other', runRole: 'root' });
    await assertSessionError('run_already_bound', () =>
      sessions.bindRun(SCOPE, { sessionId: 'sess_p', runId: 'run_foreign', runRole: 'root' }, later)
    );
    await assertSessionError('session_not_found', () =>
      sessions.bindRun(SCOPE, { sessionId: 'sess_none', runId: 'run_z', runRole: 'root' }, later)
    );

    // live_root_exists passes through as a consumer OUTCOME, not an error.
    // (run_z was seeded 'running' and bound as root above — it IS the live
    // root; a second live-root seed would violate the index on INSERT.)
    await seedRun({ id: 'run_w' });
    expect(
      await sessions.bindRun(SCOPE, { sessionId: 'sess_p', runId: 'run_w', runRole: 'root' }, later)
    ).toEqual({ outcome: 'live_root_exists', runId: 'run_w' });
  });
});

async function assertSessionError(code: string, call: () => Promise<unknown>): Promise<void> {
  try {
    await call();
    expect.unreachable(`expected SessionError ${code}`);
  } catch (error) {
    expect(error).toBeInstanceOf(SessionError);
    expect((error as SessionError).code).toBe(code);
  }
}
