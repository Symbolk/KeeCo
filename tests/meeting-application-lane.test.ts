import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, it } from 'vitest';
import { newEntityId } from '@keeco/ids';
import { SqliteDatabase } from '@keeco/storage';
import type { RunRecord } from '@keeco/agent-runtime';
import { meetingApplicationLaneGuards } from '../packages/execution-plane/src/meeting-application-lane.js';
const closes: (() => Promise<unknown>)[] = [];
afterEach(async () => {
  for (const close of closes.splice(0).reverse()) await close();
});
async function world() {
  const root = await mkdtemp(join(tmpdir(), 'meeting-lane-'));
  closes.push(() => rm(root, { recursive: true, force: true }));
  const db = await SqliteDatabase.open(join(root, 'test.sqlite'));
  closes.push(() => db.close());
  await db.transaction([
    {
      script: true,
      sql: `CREATE TABLE session_inputs(id TEXT,tenant_id TEXT,session_id TEXT,input_seq INTEGER,actor_type TEXT,actor_id TEXT,authority_ceiling TEXT,content TEXT,status TEXT); CREATE TABLE session_submissions(tenant_id TEXT,actor_id TEXT,submission_token TEXT,status TEXT,session_id TEXT,input_id TEXT); CREATE TABLE session_meetings(session_id TEXT,owner_id TEXT,body TEXT); CREATE TABLE session_meeting_sources(session_id TEXT,position INTEGER);`
    }
  ]);
  const ownerId = newEntityId(),
    userId = newEntityId(),
    tenantId = newEntityId(),
    sessionId = newEntityId(),
    meetingId = newEntityId(),
    inputId = newEntityId(),
    token = newEntityId();
  const request = {
    kind: 'meeting.organize',
    source: 'meeting-control',
    meetingId,
    sessionId,
    operation: 'start',
    requestedBy: { ownerId, userId },
    requestedAt: new Date().toISOString()
  };
  const body = {
    id: meetingId,
    sessionId,
    task: { submissionToken: token, modelId: 'not-called', request },
    revision: 0,
    processedThrough: 0
  };
  const ceiling = {
    onBehalfOf: { userId, source: 'automation' },
    localOwnerAuthentication: { ownerId, deviceId: newEntityId() }
  };
  const principal = {
    tenantId,
    subject: { kind: 'user', id: userId },
    source: 'automation',
    localOwnerAuthentication: ceiling.localOwnerAuthentication
  };
  const run = {
    id: newEntityId(),
    tenantId,
    idempotencyKey: `session-input:${inputId}`,
    input: {
      principal,
      sessionContext: { sessionId, answeringInputSeq: 1, executionOptions: { taskMode: 'execute' } }
    }
  } as RunRecord;
  await db.transaction([
    {
      sql: 'INSERT INTO session_inputs VALUES(?,?,?,?,?,?,?,?,?)',
      params: [
        inputId,
        tenantId,
        sessionId,
        1,
        'service',
        'meeting-organizer',
        JSON.stringify(ceiling),
        JSON.stringify(request),
        'accepted'
      ]
    },
    {
      sql: 'INSERT INTO session_submissions VALUES(?,?,?,?,?,?)',
      params: [tenantId, 'meeting-organizer', token, 'accepted', sessionId, inputId]
    },
    {
      sql: 'INSERT INTO session_meetings VALUES(?,?,?)',
      params: [sessionId, ownerId, JSON.stringify(body)]
    }
  ]);
  return { db, run, body, sessionId, inputId, ownerId };
}
it('proves original accepted meeting token and permits its digest writes and late inputId reconciliation', async () => {
  const w = await world();
  const guards = await meetingApplicationLaneGuards(w.db, w.run, 'session.meeting.update');
  expect(guards?.length).toBeGreaterThan(0);
  await w.db.withCommitGuard(guards!, async () => {
    await w.db.query(
      "UPDATE session_meetings SET body=json_set(body,'$.revision',1,'$.task.inputId',?) WHERE session_id=?",
      [w.inputId, w.sessionId]
    );
    await w.db.query('SELECT 1');
  });
  expect(await meetingApplicationLaneGuards(w.db, w.run, 'session.meeting.update')).not.toBeNull();
});
it('checks the historic research account mapping again in the commit guard', async () => {
  const w = await world();
  const accountId = newEntityId();
  const fields = { meetingId: w.body.id, epoch: 1, revision: 1, through: 1 };
  const research = {
    enabled: true,
    epoch: 1,
    task: {
      submissionToken: w.body.task.submissionToken,
      basis: { ...fields, ownerId: w.ownerId }
    }
  };
  await w.db.query('CREATE TABLE host_owner_legacy_accounts(owner_id TEXT,account_id TEXT)');
  await w.db.query('INSERT INTO host_owner_legacy_accounts VALUES(?,?)', [w.ownerId, accountId]);
  await w.db.query('INSERT INTO session_meeting_sources VALUES(?,1)', [w.sessionId]);
  await w.db.query('UPDATE session_meetings SET body=?', [
    JSON.stringify({
      ...w.body,
      research,
      revision: 1,
      finalized: true,
      processedThrough: 1,
      status: 'ended'
    })
  ]);
  await w.db.query(
    `UPDATE session_inputs SET actor_id='meeting-research',
    authority_ceiling=json_set(authority_ceiling,'$.meetingResearch',json(?))`,
    [JSON.stringify({ ...fields, accountId })]
  );
  await w.db.query("UPDATE session_submissions SET actor_id='meeting-research'");
  const context = w.run.input.sessionContext!;
  const run: RunRecord = {
    ...w.run,
    input: {
      ...w.run.input,
      sessionContext: {
        ...context,
        executionOptions: { ...context.executionOptions, taskMode: 'ask' }
      }
    }
  };
  const guards = await meetingApplicationLaneGuards(w.db, run, 'session.meeting.read');
  expect(guards).not.toBeNull();
  await w.db.withCommitGuard(guards!, () => w.db.query('SELECT 1'));
  await w.db.query('DELETE FROM host_owner_legacy_accounts');
  await expect(
    w.db.withCommitGuard(guards!, () => w.db.query('UPDATE session_meeting_sources SET position=2'))
  ).rejects.toThrow();
  expect(await meetingApplicationLaneGuards(w.db, run, 'session.meeting.read')).toBeNull();
});
it.each(['token', 'owner', 'input', 'sequence', 'service', 'mode', 'capability'] as const)(
  'refuses changed original %s proof',
  async (change) => {
    const w = await world();
    if (change === 'token')
      await w.db.query(
        "UPDATE session_meetings SET body=json_set(body,'$.task.submissionToken',?)",
        [newEntityId()]
      );
    if (change === 'owner')
      await w.db.query('UPDATE session_meetings SET owner_id=?', [newEntityId()]);
    if (change === 'input')
      await w.db.query('UPDATE session_submissions SET input_id=?', [newEntityId()]);
    if (change === 'sequence') w.run.input.sessionContext!.answeringInputSeq = 2;
    if (change === 'service') await w.db.query("UPDATE session_inputs SET actor_id='lookalike'");
    if (change === 'mode') w.run.input.sessionContext!.executionOptions!.taskMode = 'ask';
    expect(
      await meetingApplicationLaneGuards(
        w.db,
        w.run,
        change === 'capability' ? 'files.read' : 'session.meeting.update'
      )
    ).toBeNull();
  }
);
it('retains original token predicates at the final SQLite query', async () => {
  const w = await world();
  const guards = await meetingApplicationLaneGuards(w.db, w.run, 'session.meeting.update');
  expect(guards).not.toBeNull();
  await w.db.query("UPDATE session_meetings SET body=json_set(body,'$.task.submissionToken',?)", [
    newEntityId()
  ]);
  await expect(w.db.withCommitGuard(guards!, () => w.db.query('SELECT 1'))).rejects.toThrow();
});

import { SqliteRunStore } from '@keeco/agent-runtime';
it.each(['absent', 'empty', 'null', 'peer'] as const)(
  'keeps original native subject rejection for %s policy proof',
  async (fault) => {
    const run = {
      id: newEntityId(),
      input: {
        principal: fault === 'peer' ? { peerAccess: {} } : {},
        sessionContext: { executionOptions: { taskMode: 'execute' } }
      }
    };
    let called = false;
    const owner = {
      getRun: async () => run,
      readNativeToolDispatch: async () => ({}),
      nativeSessionSubjectGuards: async () => null,
      revalidateSessionRun: async () => ({ ok: true })
    };
    await expect(
      SqliteRunStore.prototype.nativeUseGuards.call(
        owner as never,
        { runId: run.id } as never,
        fault === 'absent'
          ? undefined
          : async () => {
              called = true;
              return fault === 'null'
                ? null
                : fault === 'peer'
                  ? [{ sql: 'SELECT 1', expectRows: 1 }]
                  : [];
            }
      )
    ).rejects.toThrow('application_execution_subject_unavailable');
    if (fault === 'peer') expect(called).toBe(false);
  }
);
