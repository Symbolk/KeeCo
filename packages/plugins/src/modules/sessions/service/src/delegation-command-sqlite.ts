import { newEntityId } from '@keeco/ids';
import type { SessionSqliteDatabase } from './sqlite.js';

/** Maps a native invocation's opaque retry key to the delegation owner's UUID.
 * This table owns no task state; all lifecycle facts remain in session_delegations.
 */
export class SqliteDelegationCommands {
  constructor(private readonly db: SessionSqliteDatabase) {}
  async initialize() {
    await this.db.migrate('session-delegation-commands', 1, [
      {
        sql: `
      CREATE TABLE session_delegation_commands (
        tenant_id TEXT NOT NULL, session_id TEXT NOT NULL, command_key TEXT NOT NULL,
        delegation_id TEXT NOT NULL UNIQUE,
        PRIMARY KEY(tenant_id,session_id,command_key)
      );`,
        script: true
      }
    ]);
  }
  async resolve(tenantId: string, sessionId: string, commandKey: string): Promise<string> {
    return this.db.coordinate(`session:${tenantId}:${sessionId}`, async () => {
      const existing = (
        await this.db.query(
          'SELECT delegation_id FROM session_delegation_commands WHERE tenant_id=? AND session_id=? AND command_key=?',
          [tenantId, sessionId, commandKey]
        )
      ).rows[0];
      if (existing) return String(existing.delegation_id);
      const id = newEntityId();
      await this.db.query('INSERT INTO session_delegation_commands VALUES(?,?,?,?)', [
        tenantId,
        sessionId,
        commandKey,
        id
      ]);
      return id;
    });
  }
}
