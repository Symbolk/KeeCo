import {
  createAssemblyModelCapacity,
  ProviderCredentialResolver,
  TenantScopeModelAccessPolicy,
  type ModelCatalogStore
} from '@keeco/model-gateway';
import { createGovernedAdHocModelCall, createSessionAutoCompaction } from '@keeco/execution-plane';
import type { SqliteDatabase } from '@keeco/storage';
import { localModelGovernance } from './local-data-models.js';

/** Local storage adapter for the same session history compactor used by the worker. */
export function createLocalSessionAutoCompaction(options: {
  db: SqliteDatabase;
  catalog(): ModelCatalogStore | undefined;
  credentials(): Promise<ProviderCredentialResolver>;
  wrap?: Parameters<typeof createGovernedAdHocModelCall>[0]['wrap'];
}): ReturnType<typeof createSessionAutoCompaction> {
  return async (input) =>
    options.db.coordinate(
      `session-auto-compaction:${input.principal.tenantId}:${input.sessionId}`,
      async () => {
        input.signal?.throwIfAborted();
        await input.validate();
        input.signal?.throwIfAborted();
        const catalog = options.catalog();
        if (!catalog) return null;
        const policy = new TenantScopeModelAccessPolicy(catalog, async (principal) => [principal]);
        const call = createGovernedAdHocModelCall({
          store: catalog,
          policy,
          credentials: await options.credentials(),
          ...(await localModelGovernance(options.db)),
          usageMeter: null,
          ...(options.wrap ? { wrap: options.wrap } : {})
        });
        return createSessionAutoCompaction(
          call,
          createAssemblyModelCapacity({ store: catalog, policy })
        )(input);
      }
    );
}
