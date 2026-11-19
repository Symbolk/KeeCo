import type { SqliteDatabase } from '@keeco/storage';
import { newEntityId } from '@keeco/ids';
import type { PeerSessionBinding } from '@keeco/connections';
import type { SessionMemoryStore } from './session-memory.js';

type Actor = { tenantId: string; userId: string };
const membership = `EXISTS(SELECT 1 FROM session_memberships m WHERE m.session_id=s.id AND m.tenant_id=s.tenant_id AND m.principal_type='human' AND m.principal_id=? AND m.status='active' AND (m.history_grant=1 OR m.role='owner'))`;
export class SqliteSessionMemoryStore implements SessionMemoryStore {
  private constructor(private readonly db: SqliteDatabase) {}
  static async open(db: SqliteDatabase) {
    await db.migrate('session-memory', 1, [
      {
        sql: 'CREATE TABLE session_memory(session_id TEXT PRIMARY KEY REFERENCES sessions(id),tenant_id TEXT NOT NULL,memory TEXT NOT NULL)'
      }
    ]);
    return new SqliteSessionMemoryStore(db);
  }
  async read(actor: Actor, id: string) {
    const row = (
      await this.db.query(
        `SELECT n.memory FROM sessions s LEFT JOIN session_memory n ON n.session_id=s.id AND n.tenant_id=s.tenant_id WHERE s.id=? AND s.tenant_id=? AND ${membership}`,
        [id, actor.tenantId, actor.userId]
      )
    ).rows[0];
    return row
      ? row.memory
        ? (JSON.parse(String(row.memory)) as Record<string, unknown>)
        : { text: '', revision: 1 }
      : null;
  }
  async write(
    actor: Actor,
    id: string,
    input: { text: string; expectedRevision: number },
    peerAccess?: PeerSessionBinding
  ) {
    return this.db.coordinate(`session-memory:${id}`, async () => {
      const current = await this.read(actor, id);
      if (!current || current.revision !== input.expectedRevision) return null;
      const row = (
        await this.db.query('SELECT next_event_seq FROM sessions WHERE id=? AND tenant_id=?', [
          id,
          actor.tenantId
        ])
      ).rows[0];
      if (!row) return null;
      const now = Date.now();
      const memory = {
        text: input.text,
        revision: input.expectedRevision + 1,
        updatedAt: new Date(now).toISOString()
      };
      const eventId = newEntityId();
      const results = await this.db.transaction([
        {
          sql: `UPDATE sessions AS s SET next_event_seq=next_event_seq+1,updated_at=? WHERE id=? AND tenant_id=? AND lifecycle='open' AND next_event_seq=? AND ${membership} AND EXISTS(SELECT 1 FROM session_memberships e WHERE e.session_id=s.id AND e.tenant_id=s.tenant_id AND e.principal_id=? AND e.principal_type='human' AND e.status='active' AND e.role IN ('owner','editor')) AND COALESCE((SELECT json_extract(n.memory,'$.revision') FROM session_memory n WHERE n.session_id=s.id AND n.tenant_id=s.tenant_id),1)=? RETURNING id`,
          params: [
            now,
            id,
            actor.tenantId,
            Number(row.next_event_seq),
            actor.userId,
            actor.userId,
            input.expectedRevision
          ]
        },
        {
          sql: `INSERT INTO session_memory SELECT s.id,s.tenant_id,? FROM sessions s WHERE s.id=? AND s.tenant_id=? AND s.next_event_seq=? AND changes()=1 ON CONFLICT(session_id) DO UPDATE SET memory=excluded.memory`,
          params: [JSON.stringify(memory), id, actor.tenantId, Number(row.next_event_seq) + 1]
        },
        {
          sql: `INSERT INTO session_events(session_id,seq,event_id,source_kind,source_id,source_event_id,actor_type,actor_id,type,payload,occurred_at) SELECT s.id,?,?, 'session',s.id,?,'human',?,'session.memory.updated',?,? FROM sessions s JOIN session_memory n ON n.session_id=s.id AND n.tenant_id=s.tenant_id WHERE s.id=? AND s.tenant_id=? AND json_extract(n.memory,'$.revision')=? AND changes()=1`,
          params: [
            Number(row.next_event_seq),
            eventId,
            `memory:${id}:${memory.revision}`,
            actor.userId,
            JSON.stringify({ revision: memory.revision, peerAccess }),
            now,
            id,
            actor.tenantId,
            memory.revision
          ]
        }
      ]);
      return results[0]?.rows.length === 1 ? memory : null;
    });
  }
}
