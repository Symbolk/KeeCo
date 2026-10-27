import {
  createAssemblyModelCapacity,
  ProviderCredentialResolver,
  PersonalLocalModelAccessPolicy,
  type ModelCatalogStore
} from '@keeco/model-gateway';
import {
  createGovernedAdHocModelCall,
  createSessionAutoCompaction,
  createNativeRunCompaction
} from '@keeco/execution-plane';
import type { SqliteDatabase } from '@keeco/storage';
import { localModelGovernance } from './local-data-models.js';

export function createLocalRunCompaction(options: {
  db: SqliteDatabase;
  catalog(): ModelCatalogStore | undefined;
  credentials(): Promise<ProviderCredentialResolver>;
  runs: Parameters<typeof createNativeRunCompaction>[0];
  goalBudget: NonNullable<Parameters<typeof createGovernedAdHocModelCall>[0]['goalBudget']>;
  wrap?: Parameters<typeof createGovernedAdHocModelCall>[0]['wrap'];
}): ReturnType<typeof createNativeRunCompaction> {
  return async (input) => {
    const catalog = options.catalog();
    if (!catalog) return false;
    const policy = new PersonalLocalModelAccessPolicy(catalog, async (principal) => [principal]);
    const call: ReturnType<typeof createGovernedAdHocModelCall> = async (request) =>
      createGovernedAdHocModelCall({
        store: catalog,
        policy,
        credentials: await options.credentials(),
        ...(await localModelGovernance(options.db)),
        usageMeter: null,
        goalBudget: options.goalBudget,
        ...(options.wrap ? { wrap: options.wrap } : {})
      })(request);
    return createNativeRunCompaction(
      options.runs,
      call,
      createAssemblyModelCapacity({ store: catalog, policy })
    )(input);
  };
}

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
        if (!catalog) {
          if (input.trigger === 'manual') throw new Error('session_compaction_model_unavailable');
          return null;
        }
        const policy = new PersonalLocalModelAccessPolicy(catalog, async (principal) => [principal]);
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
