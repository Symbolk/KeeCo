import { localUsageMeter } from './local-usage.js';
import { sameLocalOwnerExecutionAuthority } from '@keeco/contracts';
import {
  createAssemblyModelCapacity,
  ProviderCredentialResolver,
  PersonalLocalModelAccessPolicy,
  type ModelCatalogStore
} from '@keeco/model-gateway';
import {
  createGovernedAdHocModelCall,
  createSessionAutoCompaction,
  createNativeRunCompaction,
  permissionDigest,
  type SessionEvidenceReader,
  type SessionMaintenanceSourceValidator
} from '@keeco/execution-plane';
import type { ExecutionPrincipal } from '@keeco/agent-runtime';
import type { SqliteDatabase } from '@keeco/storage';
import { localModelGovernance } from './local-data-models.js';

/** Session HTTP requests carry the authenticated actor; the host supplies its
 * current device proof without changing the caller or original execution identity. */
export function createLocalSessionMaintenanceSourceValidator(options: {
  workspaceId: string;
  owner(): Promise<{ ownerId: string; userId: string; tenantId: string } | null>;
  principal(owner: {
    ownerId: string;
    userId: string;
    tenantId: string;
  }): Promise<ExecutionPrincipal>;
  reader(): Pick<SessionEvidenceReader, 'validateMaintenance'> | undefined;
}): SessionMaintenanceSourceValidator {
  return async (input, signal) => {
    const request = structuredClone(input);
    const assertCurrent = () => {
      signal?.throwIfAborted();
      if (permissionDigest(input) !== permissionDigest(request))
        throw new Error('session_maintenance_context_changed');
    };
    assertCurrent();
    const owner = await options.owner();
    const principal = request.principal;
    const reader = options.reader();
    if (
      !owner ||
      !reader ||
      principal.subject.kind !== 'user' ||
      principal.subject.id !== owner.userId ||
      principal.tenantId !== owner.tenantId ||
      principal.workspaceId !== options.workspaceId ||
      principal.peerAccess ||
      principal.accountAuthentication
    )
      throw new Error('session_maintenance_access_denied');
    const trusted = await options.principal(owner);
    if (
      !trusted.localOwnerAuthentication ||
      trusted.subject.kind !== 'user' ||
      trusted.subject.id !== owner.userId ||
      trusted.tenantId !== owner.tenantId ||
      trusted.workspaceId !== options.workspaceId ||
      trusted.localOwnerAuthentication.ownerId !== owner.ownerId ||
      !sameLocalOwnerExecutionAuthority(
        trusted.localOwnerAuthentication,
        trusted.localOwnerAuthentication
      ) ||
      (principal.localOwnerAuthentication &&
        !sameLocalOwnerExecutionAuthority(
          principal.localOwnerAuthentication,
          trusted.localOwnerAuthentication
        ))
    )
      throw new Error('session_maintenance_access_denied');
    assertCurrent();
    const authenticated = structuredClone(request);
    authenticated.principal = {
      ...authenticated.principal,
      localOwnerAuthentication: trusted.localOwnerAuthentication
    };
    await reader.validateMaintenance(authenticated, signal);
    const current = await options.owner();
    if (
      reader !== options.reader() ||
      !current ||
      current.ownerId !== owner.ownerId ||
      current.userId !== owner.userId ||
      current.tenantId !== owner.tenantId ||
      !sameLocalOwnerExecutionAuthority(
        (await options.principal(current)).localOwnerAuthentication,
        trusted.localOwnerAuthentication
      )
    )
      throw new Error('session_maintenance_access_denied');
    if (reader !== options.reader()) throw new Error('session_maintenance_access_denied');
    assertCurrent();
  };
}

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
        usageMeter: await localUsageMeter(options.db),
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
  sources?: Parameters<typeof createSessionAutoCompaction>[3];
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
        const policy = new PersonalLocalModelAccessPolicy(catalog, async (principal) => [
          principal
        ]);
        const call = createGovernedAdHocModelCall({
          store: catalog,
          policy,
          credentials: await options.credentials(),
          ...(await localModelGovernance(options.db)),
          usageMeter: await localUsageMeter(options.db),
          ...(options.wrap ? { wrap: options.wrap } : {})
        });
        return createSessionAutoCompaction(
          call,
          createAssemblyModelCapacity({ store: catalog, policy }),
          undefined,
          options.sources
        )(input);
      }
    );
}
