import { dirname } from 'node:path';
import type { SqliteDatabase } from '@keeco/storage/local';
import { SqliteProjects } from '@keeco/session';
import { LocalProjectFolders } from '@keeco/plugins/builtin/projects';
import { LocalRepositoryPushes } from '@keeco/plugins/builtin/project-files';
import { ensureTestLocalOwner } from './local-owner.js';

/** Prepare the host's actual owner, push ledger and verification migrations on isolated storage. */
export async function prepareLocalRepositoryPush(db: SqliteDatabase) {
  const owner = await ensureTestLocalOwner(db);
  const projects = new SqliteProjects(db);
  const folders = new LocalProjectFolders(projects, dirname(db.path), async () => null);
  await new LocalRepositoryPushes(db, projects, folders).initialize();
  return owner;
}
