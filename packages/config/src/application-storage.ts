import type { AppConfig, DatabaseConfig } from './index.js';

export type ApplicationStorageConfiguration =
  { engine: 'sqlite'; dataRoot: string } | { engine: 'postgresql'; database: DatabaseConfig };

/** Select one authoritative business store at the application boundary.
 * Legacy location fields remain readable; neither UI nor identity selects a database. */
export function selectApplicationStorage(
  config: Pick<AppConfig, 'storage' | 'personal' | 'database'>
): ApplicationStorageConfiguration {
  if (config.database && config.personal?.dataRoot)
    throw new Error(
      'Configure exactly one application database; SQLite and PostgreSQL cannot both own this instance.'
    );
  const inferred = config.database ? 'postgresql' : config.personal?.dataRoot ? 'sqlite' : null;
  const engine = config.storage?.engine ?? inferred;
  if (!engine || engine !== inferred)
    throw new Error('Application storage engine must match its configured database location.');
  return engine === 'postgresql'
    ? { engine, database: config.database! }
    : { engine, dataRoot: config.personal!.dataRoot };
}
