import type { Plugin } from '@keeco/cordis';
import { SqliteDatabase } from '@keeco/storage';
import { createCompositionPlugin, createCompositionRevision } from './preset.js';
import type { CompositionEntry } from './profiles/index.js';
import type { PluginRegistration } from './mount.js';

declare module '@keeco/cordis' {
  interface Context {
    sqliteDatabase: SqliteDatabase;
  }
}

/**
 * The single SQLite owner composition (T02). Every local profile (desktop-lite,
 * personal-local) mounts THIS module — never a second SqliteDatabase.open of
 * the same file — so the OS owner lock, command queue, domain migrations and
 * logical coordination keys all live in one process-wide authority.
 */
export const sqliteOwnerProfile = [
  { id: 'storage-sqlite', name: '@keeco/storage-sqlite' }
] as const satisfies readonly CompositionEntry[];

/** The owner module as a registration, for composition into larger local profiles. */
export function sqliteOwnerRegistration(
  filename: string,
  beforePublish?: (database: SqliteDatabase) => Promise<void>
): PluginRegistration {
  return {
    name: '@keeco/storage-sqlite',
    plugin: {
      name: 'keeco-storage-sqlite',
      provide: ['sqliteDatabase'],
      async apply(ctx) {
        const db = await SqliteDatabase.open(filename);
        ctx.effect(() => () => db.close(), 'sqlite-owner');
        await beforePublish?.(db);
        ctx.provide('sqliteDatabase', db);
      }
    }
  };
}

/** Standalone owner composition for hosts that mount nothing else yet. */
export function createSqliteOwnerPlugin(filename: string): Plugin {
  return createCompositionPlugin(
    createCompositionRevision('sqlite-owner', sqliteOwnerProfile, []),
    [sqliteOwnerRegistration(filename)]
  );
}
