import type { SqliteDriverPort } from '@keeco/storage/driver';
import type { SqliteDatabase } from '@keeco/storage';

export type AppStoreDatabase = Pick<
  SqliteDriverPort,
  'query' | 'transaction' | 'migrate' | 'coordinate'
> &
  Partial<
    Pick<SqliteDatabase, 'withCommitGuard' | 'withLifecycleCommitGuard' | 'withReadConsumerGuard'>
  >;

/** Async guarded consumers require the actual host implementation, never an ambient emulation. */
export function guardedAppStoreDatabase(db: AppStoreDatabase) {
  if (!db.withCommitGuard || !db.withLifecycleCommitGuard || !db.withReadConsumerGuard)
    throw new Error('app_store_guarded_consumer_unavailable');
  return {
    withCommitGuard: db.withCommitGuard.bind(db),
    withLifecycleCommitGuard: db.withLifecycleCommitGuard.bind(db),
    withReadConsumerGuard: db.withReadConsumerGuard.bind(db)
  };
}
