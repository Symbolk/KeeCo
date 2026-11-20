import type { SqliteDatabase } from '@keeco/storage';
import type { SkillStore, SkillStoreReader } from './store.js';
import { SkillError } from './types.js';
import { SkillState } from './memory.js';

/** SQLite is authoritative; no state survives a call. Domain transitions are shared with the contract test adapter. */
export class SqliteSkillStore implements SkillStore {
  private constructor(private readonly db: SqliteDatabase) {}
  async withReadCommitGuard<T>(tenantId: string, task: () => Promise<T>): Promise<T> {
    const row = (
      await this.db.query('SELECT revision FROM skill_owner_state WHERE tenant_id=?', [tenantId])
    ).rows[0];
    if (!row) throw new SkillError('skill_not_found', 'Skill source state is unavailable');
    // All original Skill writes increment this owner-state revision. The same
    // worker repeats this predicate after consumer writes, immediately before
    // COMMIT, so a receipt cannot outlive the state used to prepare its bytes.
    return this.db.withLifecycleCommitGuard({ active: true, onDispose: () => () => {} }, () =>
      this.db.withReadConsumerGuard(() =>
        this.db.withCommitGuard(
          [
            {
              sql: 'SELECT revision FROM skill_owner_state WHERE tenant_id=? AND revision=?',
              params: [tenantId, Number(row.revision)],
              expectRows: 1,
              repeatableRead: true,
              beforeCommit: true
            }
          ],
          task
        )
      )
    );
  }
  readOnly(): SkillStoreReader {
    return {
      getSkill: (tenantId, key) =>
        this.access(tenantId, false, (state) => state.getSkill(tenantId, key), true),
      getRevision: (tenantId, id) =>
        this.access(tenantId, false, (state) => state.getRevision(tenantId, id), true),
      listRevisions: (tenantId, id) =>
        this.access(tenantId, false, (state) => state.listRevisions(tenantId, id), true)
    };
  }
  static async open(db: SqliteDatabase) {
    await db.migrate('skills', 1, [
      {
        sql: 'CREATE TABLE skill_owner_state(tenant_id TEXT PRIMARY KEY,revision INTEGER NOT NULL,state TEXT NOT NULL)'
      }
    ]);
    await db.migrate('asset-i18n-skills', 1, [
      {
        sql: 'CREATE TABLE skill_i18n_backup(tenant_id TEXT PRIMARY KEY,revision INTEGER NOT NULL,state TEXT NOT NULL)'
      }
    ]);
    await db.migrate('skill-local-owner', 1, [
      {
        sql: 'CREATE TABLE skill_local_owner_backup(tenant_id TEXT PRIMARY KEY,revision INTEGER NOT NULL,state TEXT NOT NULL)'
      }
    ]);
    return new SqliteSkillStore(db);
  }
  private async access<T>(
    tenantId: string,
    write: boolean,
    run: (state: SkillState) => Promise<T>,
    readOnly = false
  ): Promise<T> {
    return this.db.coordinate(`skills:${tenantId}`, async () => {
      const row = (
        await this.db.query('SELECT revision,state FROM skill_owner_state WHERE tenant_id=?', [
          tenantId
        ])
      ).rows[0];
      const snapshot = row
        ? (JSON.parse(String(row.state)) as Record<string, [string, unknown][]>)
        : undefined;
      let ownerMigrated = false;
      if (
        snapshot &&
        (
          await this.db.query(
            "SELECT 1 FROM sqlite_master WHERE type='table' AND name='host_owner_legacy_accounts'"
          )
        ).rows.length
      ) {
        const aliases = new Map(
          (
            await this.db.query(
              `SELECT a.account_id,a.owner_id FROM host_owner_legacy_accounts a
           JOIN host_owners h ON h.owner_id=a.owner_id WHERE h.tenant_id=?`,
              [tenantId]
            )
          ).rows.map((alias) => [String(alias.account_id), String(alias.owner_id)])
        );
        // Only the mutable skill ownership is rekeyed. Revision authors,
        // signatures, manifests and publication evidence retain their original bytes.
        for (const [, value] of snapshot.skills ?? []) {
          const skill = value as Record<string, unknown>;
          const owner =
            typeof skill.createdBy === 'string' ? aliases.get(skill.createdBy) : undefined;
          if (owner && skill.tenantId === tenantId) {
            skill.createdBy = owner;
            ownerMigrated = true;
          }
        }
      }
      const state = new SkillState(snapshot);
      const migrated = row && JSON.stringify(state.snapshot()) !== String(row.state);
      if (readOnly && migrated)
        throw new SkillError(
          'invalid_revision',
          'Skill storage requires an explicit migration before read-only use'
        );
      const result = await run(state);
      if (write || migrated)
        await this.db.transaction([
          ...(ownerMigrated && row
            ? [
                {
                  sql: 'INSERT OR IGNORE INTO skill_local_owner_backup VALUES(?,?,?)',
                  params: [tenantId, Number(row.revision), String(row.state)]
                }
              ]
            : []),
          ...(migrated
            ? [
                {
                  sql: 'INSERT OR IGNORE INTO skill_i18n_backup VALUES(?,?,?)',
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
