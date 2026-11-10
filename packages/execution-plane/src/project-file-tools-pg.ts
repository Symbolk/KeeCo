import type { Pool } from 'pg';
import { PgProjectFiles, ownedSessionProjectFile } from '@keeco/plugins/builtin/sessions';
import type { ProjectFileToolStorage } from './project-file-tools.js';
import { withWebProjectFileWrite } from './web-application-call.js';

export function pgProjectFileToolStorage(pool: Pool): ProjectFileToolStorage {
  const files = new PgProjectFiles(pool);
  return {
    files,
    target: (actor, sessionId) => ownedSessionProjectFile(pool, actor, sessionId),
    writeBound(input, resolveProject) {
      const { actor, sessionId, native, path, content, expectedVersion } = input;
      const args = { path, content, expectedVersion };
      return withWebProjectFileWrite(pool, native, actor, sessionId, args, async () =>
        files.write(actor, await resolveProject(), args)
      );
    }
  };
}
