import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { SqliteDatabase } from '@keeco/storage';
import { SqliteSkillStore, SqliteSkillPublicationStore } from '@keeco/skills';
import {
  SqliteAppStoreCatalog,
  SqliteAppStoreInstallations
} from '@keeco/plugin-platform/resources';
import { skillStoreSourceContract } from './helpers/app-store-skill-source.js';
skillStoreSourceContract(async () => {
  const root = await mkdtemp(join(tmpdir(), 'keeco-skill-source-contract-'));
  const db = await SqliteDatabase.open(join(root, 'isolated.sqlite'));
  return {
    store: await SqliteSkillStore.open(db),
    pins: await SqliteSkillPublicationStore.open(db),
    catalog: await SqliteAppStoreCatalog.open(db),
    installations: await SqliteAppStoreInstallations.open(db),
    async failRevision(enabled) {
      await db.query('DROP TRIGGER IF EXISTS fail_skill_revision');
      if (enabled)
        await db.query(
          "CREATE TRIGGER fail_skill_revision BEFORE UPDATE ON skill_owner_state WHEN json_array_length(json_extract(NEW.state,'$.revisions')) > json_array_length(json_extract(OLD.state,'$.revisions')) BEGIN SELECT RAISE(ABORT,'isolated_revision_failure'); END"
        );
    },
    async tamper(tenantId, revisionId, author) {
      const row = (
        await db.query('SELECT state FROM skill_owner_state WHERE tenant_id=?', [tenantId])
      ).rows[0]!;
      const state = JSON.parse(String(row.state));
      const revision = state.revisions.find(([id]: [string, unknown]) => id === revisionId)[1];
      if (author) revision.nativeBuild.author.id = author;
      else revision.manifest.instructionTemplate = 'Tampered instruction.';
      await db.query('UPDATE skill_owner_state SET state=? WHERE tenant_id=?', [
        JSON.stringify(state),
        tenantId
      ]);
    },
    async failPublication(enabled) {
      await db.query('DROP TRIGGER IF EXISTS fail_skill_publication');
      if (enabled)
        await db.query(
          "CREATE TRIGGER fail_skill_publication BEFORE INSERT ON plugin_resource_publication_admissions BEGIN SELECT RAISE(ABORT,'isolated_publication_failure'); END"
        );
    },
    async close() {
      await db.close();
      await rm(root, { recursive: true, force: true });
    }
  };
});
