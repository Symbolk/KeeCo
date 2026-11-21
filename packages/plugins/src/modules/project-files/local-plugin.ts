import type { Plugin } from '@keeco/cordis';
import { LocalCodeFiles } from './local-files.js';
import { LocalProjectChanges } from './local-changes.js';
import { LocalProjectGit } from './local-git.js';
import {
  LocalProjectEnvironments,
  type ProjectDependencyRuntimePort
} from './local-environments.js';

declare module '@keeco/cordis' {
  interface Context {
    workspaceFiles: LocalCodeFiles;
    workspaceChanges: LocalProjectChanges;
    workspaceGit: LocalProjectGit;
    workspaceEnvironments: LocalProjectEnvironments;
  }
}

export const localWorkspaceFilesPlugin: Plugin.Object = {
  name: 'keeco-local-workspace-files',
  inject: ['sqliteDatabase', 'localProjectFolders'],
  provide: ['workspaceFiles'],
  async apply(ctx) {
    const files = new LocalCodeFiles(ctx.sqliteDatabase, ctx.localProjectFolders);
    ctx.effect(() => () => files.dispose());
    await files.initialize();
    ctx.provide('workspaceFiles', files);
  }
};

export const localWorkspaceChangesPlugin: Plugin.Object = {
  name: 'keeco-local-workspace-changes',
  inject: ['localProjectFolders'],
  provide: ['workspaceChanges'],
  apply(ctx) {
    const changes = new LocalProjectChanges(ctx.localProjectFolders);
    ctx.effect(() => () => changes.dispose());
    ctx.provide('workspaceChanges', changes);
  }
};

export const localWorkspaceGitPlugin: Plugin.Object = {
  name: 'keeco-local-workspace-git',
  inject: ['localProjectFolders', 'workspaceFiles'],
  provide: ['workspaceGit'],
  apply(ctx) {
    const git = new LocalProjectGit(ctx.localProjectFolders, ctx.workspaceFiles);
    ctx.effect(() => () => git.dispose());
    ctx.provide('workspaceGit', git);
  }
};

export function createWorkspaceEnvironmentsPlugin(
  directory: string,
  dependencies: () => ProjectDependencyRuntimePort
): Plugin.Object {
  return {
    name: 'keeco-local-workspace-environments',
    inject: ['sqliteDatabase', 'workspaceFiles'],
    provide: ['workspaceEnvironments'],
    async apply(ctx) {
      const environments = new LocalProjectEnvironments(
        ctx.sqliteDatabase,
        ctx.workspaceFiles,
        directory,
        dependencies()
      );
      ctx.effect(() => () => environments.dispose());
      await environments.initialize();
      ctx.provide('workspaceEnvironments', environments);
    }
  };
}
