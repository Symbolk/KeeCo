import type { SqliteDatabase } from '@keeco/storage';
import type { SkillStore } from './store.js';
import { SkillState } from './memory.js';

/** SQLite is authoritative; no state survives a call. Domain transitions are shared with the contract test adapter. */
export class SqliteSkillStore implements SkillStore {
  private constructor(private readonly db: SqliteDatabase) {}
  static async open(db: SqliteDatabase) {
    await db.migrate('skills', 1, [
      {
        sql: 'CREATE TABLE skill_owner_state(tenant_id TEXT PRIMARY KEY,revision INTEGER NOT NULL,state TEXT NOT NULL)'
      }
    ]);
    await db.migrate('asset-localization-skills', 1, [
      {
        sql: 'CREATE TABLE skill_localization_backup(tenant_id TEXT PRIMARY KEY,revision INTEGER NOT NULL,state TEXT NOT NULL)'
      }
    ]);
    return new SqliteSkillStore(db);
  }
  private async access<T>(
    tenantId: string,
    write: boolean,
    run: (state: SkillState) => Promise<T>
  ): Promise<T> {
    return this.db.coordinate(`skills:${tenantId}`, async () => {
      const row = (
        await this.db.query('SELECT revision,state FROM skill_owner_state WHERE tenant_id=?', [
          tenantId
        ])
      ).rows[0];
      const state = new SkillState(row ? JSON.parse(String(row.state)) : undefined);
      const migrated = row && JSON.stringify(state.snapshot()) !== String(row.state);
      const result = await run(state);
      if (write || migrated)
        await this.db.transaction([
          ...(migrated
            ? [
                {
                  sql: 'INSERT OR IGNORE INTO skill_localization_backup VALUES(?,?,?)',
                  params: [tenantId, Number(row.revision), String(row.state)]
                }
              ]
            : []),
          row
            ? {
                sql: 'UPDATE skill_owner_state SET state=?,revision=revision+1 WHERE tenant_id=? AND revision=? RETURNING revision',
                params: [JSON.stringify(state.snapshot()), tenantId, Number(row.revision)],
                expectRows: 1
              }
            : {
                sql: 'INSERT INTO skill_owner_state VALUES(?,1,?)',
                params: [tenantId, JSON.stringify(state.snapshot())]
              }
        ]);
      return result;
    });
  }
  createSkill(
    ...args: Parameters<SkillStore['createSkill']>
  ): ReturnType<SkillStore['createSkill']> {
    return this.access(args[0].tenantId, true, (state) => state.createSkill(...args));
  }
  updateSkillProfile(
    ...args: Parameters<SkillStore['updateSkillProfile']>
  ): ReturnType<SkillStore['updateSkillProfile']> {
    return this.access(args[0], true, (state) => state.updateSkillProfile(...args));
  }
  updateSkillStatus(
    ...args: Parameters<SkillStore['updateSkillStatus']>
  ): ReturnType<SkillStore['updateSkillStatus']> {
    return this.access(args[0], true, (state) => state.updateSkillStatus(...args));
  }
  getSkill(...args: Parameters<SkillStore['getSkill']>): ReturnType<SkillStore['getSkill']> {
    return this.access(args[0], false, (state) => state.getSkill(...args));
  }
  listSkills(...args: Parameters<SkillStore['listSkills']>): ReturnType<SkillStore['listSkills']> {
    return this.access(args[0], false, (state) => state.listSkills(...args));
  }
  putDraft(...args: Parameters<SkillStore['putDraft']>): ReturnType<SkillStore['putDraft']> {
    return this.access(args[0].tenantId, true, (state) => state.putDraft(...args));
  }
  getDraft(...args: Parameters<SkillStore['getDraft']>): ReturnType<SkillStore['getDraft']> {
    return this.access(args[0], false, (state) => state.getDraft(...args));
  }
  deleteDraft(
    ...args: Parameters<SkillStore['deleteDraft']>
  ): ReturnType<SkillStore['deleteDraft']> {
    return this.access(args[0], true, (state) => state.deleteDraft(...args));
  }
  appendRevision(
    ...args: Parameters<SkillStore['appendRevision']>
  ): ReturnType<SkillStore['appendRevision']> {
    return this.access(args[0].tenantId, true, (state) => state.appendRevision(...args));
  }
  getRevision(
    ...args: Parameters<SkillStore['getRevision']>
  ): ReturnType<SkillStore['getRevision']> {
    return this.access(args[0], false, (state) => state.getRevision(...args));
  }
  listRevisions(
    ...args: Parameters<SkillStore['listRevisions']>
  ): ReturnType<SkillStore['listRevisions']> {
    return this.access(args[0], false, (state) => state.listRevisions(...args));
  }
  revokeRevision(
    ...args: Parameters<SkillStore['revokeRevision']>
  ): ReturnType<SkillStore['revokeRevision']> {
    return this.access(args[0].tenantId, true, (state) => state.revokeRevision(...args));
  }
  getRevocation(
    ...args: Parameters<SkillStore['getRevocation']>
  ): ReturnType<SkillStore['getRevocation']> {
    return this.access(args[0], false, (state) => state.getRevocation(...args));
  }
  putAssetMeta(
    ...args: Parameters<SkillStore['putAssetMeta']>
  ): ReturnType<SkillStore['putAssetMeta']> {
    return this.access(args[0].tenantId, true, (state) => state.putAssetMeta(...args));
  }
  getAssetMeta(
    ...args: Parameters<SkillStore['getAssetMeta']>
  ): ReturnType<SkillStore['getAssetMeta']> {
    return this.access(args[0], false, (state) => state.getAssetMeta(...args));
  }
}
