import type { Plugin } from '@keeco/cordis';
import { SqliteDatabase } from '@keeco/storage';
import { createSqliteSessionPersistencePlugin } from '@keeco/plugin-platform';
import { createCompositionPlugin, createCompositionRevision } from './preset.js';
import type { CompositionEntry } from './profile.js';

declare module '@keeco/cordis' {
  interface Context {
    sqliteDatabase: SqliteDatabase;
  }
}

/** Storage slice of desktop-lite; this does not claim an identity, RunStore or
 * mobile implementation. Unsupported full-node capabilities are not mounted. */
export const desktopLiteStorageProfile = [
  { id: 'storage-sqlite', name: '@keeco/storage-sqlite' },
  { id: 'session-persistence-sqlite', name: '@keeco/session-persistence-sqlite' }
] as const satisfies readonly CompositionEntry[];

export function createDesktopLiteStoragePlugin(filename: string): Plugin {
  return createCompositionPlugin(
    createCompositionRevision('desktop-lite-storage', desktopLiteStorageProfile, []),
    [
      {
        name: '@keeco/storage-sqlite',
        plugin: {
          name: 'keeco-storage-sqlite',
          provide: ['sqliteDatabase'],
          async apply(ctx) {
            const db = await SqliteDatabase.open(filename);
            ctx.effect(() => () => db.close(), 'desktop-lite-sqlite-owner');
            ctx.provide('sqliteDatabase', db);
          }
        }
      },
      {
        name: '@keeco/session-persistence-sqlite',
        plugin: {
          name: 'keeco-session-persistence-sqlite',
          inject: ['sqliteDatabase'],
          async apply(ctx) {
            await ctx.plugin(createSqliteSessionPersistencePlugin(ctx.sqliteDatabase));
          }
        }
      }
    ]
  );
}
