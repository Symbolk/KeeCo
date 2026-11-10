import { ensureTestLocalOwner } from './local-owner.js';
import { newEntityId } from '@keeco/ids';
import { SqliteDatabase } from '@keeco/storage';
import { defaultCompanionSettings } from '@keeco/contracts';
import type { SessionGoalRecord, SqliteSessionStore } from '@keeco/session';
import type { SqliteAccountConnections, OutboundCredentialPort } from '@keeco/identity';
import { LocalCompanionGoalMigration } from '../../apps/api/src/companion-local-goals.js';

/** Real source transaction tables in a private SQLite file. Only session projections are port fixtures. */
export async function migrationSource(
  path: string,
  accountId: string,
  fetchImpl: typeof fetch,
  deviceKey: string,
  capture = async () => 'user: 验收上下文',
  status: 'active' | 'paused' = 'active'
) {
  const db = await SqliteDatabase.open(path);
  const actor = await ensureTestLocalOwner(db),
    sessionId = newEntityId(),
    goalId = newEntityId(),
    connectionId = newEntityId();
  const now = new Date();
  const goal = {
    id: goalId,
    sessionId,
    tenantId: actor.tenantId,
    revision: 0,
    status,
    objective: '隔离验收：迁云后继续',
    createdAt: now,
    updatedAt: now,
    nextWake: now,
    quota: { maxWakes: 5, maxElapsedMs: 900000 },
    continuationPolicy: { intervalMs: 60000, maxWakes: 5 },
    authorization: {
      companionPolicy: { ownerId: actor.ownerId, revision: 1 },
      execution: { plugins: [], connectors: [], attachmentVersionIds: [] }
    }
  } as unknown as SessionGoalRecord;
  for (const sql of [
    'CREATE TABLE sessions(id TEXT,next_event_seq INTEGER,next_input_seq INTEGER)',
    'CREATE TABLE companion_settings(owner_id TEXT,revision INTEGER)',
    'CREATE TABLE session_goals(id TEXT,session_id TEXT,tenant_id TEXT,revision INTEGER,status TEXT,next_wake INTEGER,updated_at INTEGER)',
    'CREATE TABLE session_aliases(source_kind TEXT,source_id TEXT,session_id TEXT,tenant_id TEXT)',
    'CREATE TABLE session_events(session_id TEXT,type TEXT,payload TEXT)',
    "CREATE TABLE session_inputs(session_id TEXT,status TEXT,kind TEXT DEFAULT 'advance')",
    'CREATE TABLE agent_runs(id TEXT,session_id TEXT,status TEXT,barrier TEXT)',
    'CREATE TABLE agent_attempts(run_id TEXT,status TEXT)',
    'CREATE TABLE agent_call_correlations(run_id TEXT,dispatch_state TEXT,kind TEXT,receipt TEXT)',
    'CREATE TABLE agent_session_mappings(run_id TEXT,released_at TEXT)',
    'CREATE TABLE agent_calls(run_id TEXT,status TEXT)'
  ])
    await db.query(sql);
  await db.query('INSERT INTO sessions VALUES(?,0,0)', [sessionId]);
  await db.query('INSERT INTO companion_settings VALUES(?,1)', [actor.ownerId]);
  await db.query('INSERT INTO session_goals VALUES(?,?,?,0,?,?,?)', [
    goalId,
    sessionId,
    actor.tenantId,
    status,
    now.getTime(),
    now.getTime()
  ]);
  await db.query("INSERT INTO session_aliases VALUES('personal-companion',?,?,?)", [
    actor.ownerId,
    sessionId,
    actor.tenantId
  ]);
  const service = new LocalCompanionGoalMigration({
    db,
    sessions: {
      getGoal: async () => goal,
      getSession: async () => ({ ownerId: actor.userId, nextEventSeq: 0, nextInputSeq: 0 }),
      appendEvents: async () => []
    } as unknown as SqliteSessionStore,
    settings: {
      read: async () => ({
        ownerId: actor.ownerId,
        revision: 1,
        updatedAt: now.toISOString(),
        settings: { ...defaultCompanionSettings(), enabled: true, continuous: true }
      }),
      save: async () => {
        throw Error('unused');
      }
    },
    links: {
      list: async () => [
        {
          id: connectionId,
          ownerId: actor.ownerId,
          accountId,
          state: 'connected',
          baseUrl: 'https://cloud.example.test',
          targetScope: 'test'
        }
      ]
    } as unknown as SqliteAccountConnections,
    credentials: {
      outboundCredentialOf: async () => ({
        kind: 'ok',
        baseUrl: 'https://cloud.example.test',
        deviceKey
      })
    } as unknown as OutboundCredentialPort,
    capture,
    assertIdle: async () => {},
    fetchImpl
  });
  await service.initialize();
  return {
    db,
    service,
    actor,
    goalId,
    sessionId,
    input: { goalId, sessionId, connectionId, expectedRevision: 0 }
  };
}
