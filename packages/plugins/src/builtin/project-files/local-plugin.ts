import type { Context, Plugin } from '@keeco/cordis';
import type { SqliteDatabase } from '@keeco/storage/local';
import type { LocalProjectFolders } from '../projects/local-folders.js';
import { LocalCodeFiles } from './local-files.js';
import { LocalCodeExecution, type CodeSandboxPort } from './local-execution.js';
import { LocalProjectChanges } from './local-changes.js';
import { LocalProjectGit } from './local-git.js';

export interface LocalCodingService {
  changes: LocalProjectChanges;
  files: LocalCodeFiles;
  execution: LocalCodeExecution;
  git: LocalProjectGit;
}
declare module '@keeco/cordis' {
  interface Context {
    localCoding: LocalCodingService;
  }
}
export function createLocalCodingPlugin(options: {
  db: SqliteDatabase;
  folders: LocalProjectFolders;
  directory: string;
  sandbox: CodeSandboxPort;
}): Plugin.Object {
  return {
    name: 'keeco-local-coding',
    provide: ['localCoding'],
    async apply(ctx: Context) {
      const files = new LocalCodeFiles(options.db, options.folders);
      await files.initialize();
      const execution = new LocalCodeExecution(
        options.db,
        files,
        options.directory,
        options.sandbox
      );
      await execution.initialize();
      const git = new LocalProjectGit(options.folders, files);
      const changes = new LocalProjectChanges(options.folders);
      ctx.effect(() => async () => {
        await changes.dispose();
        git.dispose();
        files.dispose();
        await execution.dispose();
      });
      ctx.provide('localCoding', {
        changes,
        files,
        execution,
        git
      });
    }
  };
}
