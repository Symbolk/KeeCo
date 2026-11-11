import type { Pool } from 'pg';
import { OpsStoreUnavailable, type OpsAction, type OpsStore } from './ops-store.js';
export class PgOpsStore implements OpsStore {
  constructor(private readonly pool: Pool) {}
  async runs() {
    try {
      return (
        await this.pool.query<Awaited<ReturnType<OpsStore['runs']>>[number]>(
          'SELECT id, status, created_at, updated_at FROM agent_runs ORDER BY updated_at DESC LIMIT 20'
        )
      ).rows;
    } catch {
      throw new OpsStoreUnavailable();
    }
  }
  async auditTrail() {
    try {
      return (
        await this.pool.query('SELECT * FROM ops_audit_trail ORDER BY created_at DESC LIMIT 50')
      ).rows.map((row) => ({
        id: row.id,
        action: row.action,
        resourceId: row.resource_id,
        actorId: row.actor_id,
        note: row.note,
        createdAt: new Date(row.created_at).toISOString()
      }));
    } catch {
      throw new OpsStoreUnavailable();
    }
  }
  async recordAction(input: OpsAction) {
    try {
      const result = await this.pool.query(
        'INSERT INTO ops_audit_trail (id, action, resource_id, actor_id, note, created_at) VALUES ($1, $2, $3, $4, $5, now()) RETURNING id',
        [input.id, input.action, input.resourceId, input.actorId, input.note]
      );
      if (result.rows.length !== 1 || result.rows[0].id !== input.id)
        throw new OpsStoreUnavailable();
    } catch {
      throw new OpsStoreUnavailable();
    }
  }
}
