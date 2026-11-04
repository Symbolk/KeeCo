/** Node async context adapter; all declaration and persistence rules live in the shared core. */
import { AsyncLocalStorage } from 'node:async_hooks';
import { SqliteApplicationPermissionDeclarations as Core } from './application-permission-declarations-core.js';
export * from './application-permission-declarations-core.js';
export type SqliteApplicationPermissionDeclarations = Core;
export const SqliteApplicationPermissionDeclarations = {
  open(...args: Parameters<typeof Core.open>): ReturnType<typeof Core.open> {
    const [db, runs, currentScope, policy, dependencies, maintenanceScope] = args;
    return Core.open(
      db,
      runs,
      currentScope,
      policy,
      dependencies,
      maintenanceScope,
      <T>() => new AsyncLocalStorage<T>()
    );
  }
};
