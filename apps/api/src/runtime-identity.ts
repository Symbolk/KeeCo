import type { FastifyInstance } from 'fastify';

/** Web runtime entrypoints require persistent cloud account storage. */
export function assertRuntimeIdentityStorage(database: unknown): void {
  if (!database)
    throw new Error(
      'Persistent identity storage is required; configure PostgreSQL before starting KeeCo'
    );
}

/** Web always authenticates cloud accounts; configuration cannot mint a local account. */
export function registerManagedAuthMode(app: FastifyInstance): void {
  app.get('/api/public/v1/auth-mode', async () => ({ mode: 'managed' }));
}
