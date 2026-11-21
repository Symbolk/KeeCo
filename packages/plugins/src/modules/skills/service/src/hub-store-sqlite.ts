import type { SqliteDatabase } from '@keeco/storage';
import type { SkillHubStore } from './hub-store.js';
import { InMemorySkillHubStore } from './hub-store-memory.js';

/** SQLite owns each transition; the shared transition model is loaded afresh per call. */
export class SqliteSkillHubStore implements SkillHubStore {
  private constructor(private readonly db: SqliteDatabase) {}
  static async open(db: SqliteDatabase) {
    await db.migrate('skill-hub', 1, [
      {
        sql: 'CREATE TABLE skill_hub_state(tenant_id TEXT PRIMARY KEY, revision INTEGER NOT NULL, state TEXT NOT NULL)'
      }
    ]);
    return new SqliteSkillHubStore(db);
  }
  private async access<T>(
    tenantId: string,
    write: boolean,
    operation: (state: InMemorySkillHubStore) => Promise<T>
  ): Promise<T> {
    return this.db.coordinate(`skill-hub:${tenantId}`, async () => {
      const row = (
        await this.db.query('SELECT revision,state FROM skill_hub_state WHERE tenant_id=?', [
          tenantId
        ])
      ).rows[0];
      const state = new InMemorySkillHubStore(row ? JSON.parse(String(row.state)) : undefined);
      const result = await operation(state);
      if (write)
        await this.db.transaction([
          row
            ? {
                sql: 'UPDATE skill_hub_state SET state=?,revision=revision+1 WHERE tenant_id=? AND revision=? RETURNING revision',
                params: [JSON.stringify(state.snapshot()), tenantId, Number(row.revision)],
                expectRows: 1
              }
            : {
                sql: 'INSERT INTO skill_hub_state VALUES(?,1,?)',
                params: [tenantId, JSON.stringify(state.snapshot())]
              }
        ]);
      return result;
    });
  }
  insertAcquisition(...args: Parameters<SkillHubStore['insertAcquisition']>) {
    return this.access(args[0].tenantId, true, (s) => s.insertAcquisition(...args));
  }
  getAcquisition(...args: Parameters<SkillHubStore['getAcquisition']>) {
    return this.access(args[0], false, (s) => s.getAcquisition(...args));
  }
  getAcquisitionByToken(...args: Parameters<SkillHubStore['getAcquisitionByToken']>) {
    return this.access(args[0], false, (s) => s.getAcquisitionByToken(...args));
  }
  findInstalledAcquisition(...args: Parameters<SkillHubStore['findInstalledAcquisition']>) {
    return this.access(args[0], false, (s) => s.findInstalledAcquisition(...args));
  }
  transitionAcquisition(...args: Parameters<SkillHubStore['transitionAcquisition']>) {
    return this.access(args[0], true, (s) => s.transitionAcquisition(...args));
  }
  updateAcquisition(...args: Parameters<SkillHubStore['updateAcquisition']>) {
    return this.access(args[0], true, (s) => s.updateAcquisition(...args));
  }
  listAcquisitions(...args: Parameters<SkillHubStore['listAcquisitions']>) {
    return this.access(args[0], false, (s) => s.listAcquisitions(...args));
  }
  findInstalledByLocalSkill(...args: Parameters<SkillHubStore['findInstalledByLocalSkill']>) {
    return this.access(args[0], false, (s) => s.findInstalledByLocalSkill(...args));
  }
  insertUseFact(...args: Parameters<SkillHubStore['insertUseFact']>) {
    return this.access(args[0].tenantId, true, (s) => s.insertUseFact(...args));
  }
  listUseFacts(...args: Parameters<SkillHubStore['listUseFacts']>) {
    return this.access(args[0], false, (s) => s.listUseFacts(...args));
  }
}
