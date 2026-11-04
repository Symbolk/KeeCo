import {
  appStorePreparationTargetSchema,
  appStorePreparationScopeSchema,
  appStoreRealizationEvidenceSchema,
  APP_STORE_PREPARATION_BINDING_LIMIT,
  type AppStorePreparationTarget,
  type AppStorePreparationScope,
  type AppStorePreparationBinding,
  type AppStoreOperation,
  type AppStoreOwner,
  type AppStorePlan,
  type AppStoreRealizationEvidence
} from '@keeco/contracts';
import { AppStoreError } from './catalog.js';
import { digest, validate } from './installation-planning.js';

export function sameTarget(
  a: AppStorePreparationTarget | undefined,
  b: AppStorePreparationTarget | undefined
): boolean {
  return !!a && !!b && a.kind === b.kind && a.host === b.host && a.hostId === b.hostId;
}

export function preparationTarget(
  input: unknown,
  host: AppStorePlan['host']
): AppStorePreparationTarget {
  if (!input) throw new AppStoreError('app_store_target_required');
  const target = validate(appStorePreparationTargetSchema, input);
  if (target.host !== host) throw new AppStoreError('app_store_host_unsupported');
  return target;
}

export function preparationScope(input: AppStorePreparationScope): AppStorePreparationScope {
  return validate(appStorePreparationScopeSchema, input);
}

export function graphBindings(graph: AppStorePlan['graph']): AppStorePreparationBinding[] {
  return graph.map(({ itemId, versionId, artifactDigest, manifest }) => ({
    itemId,
    versionId,
    artifactDigest,
    ...(manifest.schemaVersion === 2
      ? { components: manifest.composition.provides.map(({ key, kind }) => ({ key, kind })) }
      : {})
  }));
}

export function mergeBindings(
  ...groups: (AppStorePreparationBinding[] | undefined)[]
): AppStorePreparationBinding[] {
  const result: AppStorePreparationBinding[] = [];
  for (const binding of groups.flatMap((group) => group ?? [])) {
    const index = result.findIndex(
      (entry) => entry.itemId === binding.itemId && entry.versionId === binding.versionId
    );
    if (index < 0) result.push(binding);
    else if (result[index]!.components === undefined && binding.components !== undefined)
      result[index] = binding;
  }
  return result;
}

export function assertPreparationCapacity(bindings: readonly AppStorePreparationBinding[]): void {
  if (bindings.length > APP_STORE_PREPARATION_BINDING_LIMIT)
    throw new AppStoreError('app_store_cleanup_required');
}

/** Reconstruct only this installation's original target obligations from its
 * authority ledger. Failed/superseded preparation is not a cleanup receipt. */
export function outstandingPreparationBindings(
  history: readonly {
    operation: AppStoreOperation;
    receipt: unknown;
    plan?: AppStorePlan | null;
  }[],
  target: AppStorePreparationTarget
): AppStorePreparationBinding[] {
  let outstanding: AppStorePreparationBinding[] = [];
  for (const { operation, receipt, plan } of history) {
    if (!sameTarget(operation.target, target)) continue;
    if (['install', 'update', 'enable'].includes(operation.action)) {
      if (operation.attempt > 0)
        outstanding = mergeBindings(
          outstanding,
          enrichBindings(operation.preparationBindings ?? [], plan ? graphBindings(plan.graph) : [])
        );
      continue;
    }
    if (operation.phase !== 'succeeded') continue;
    const parsed = appStoreRealizationEvidenceSchema.safeParse(receipt);
    if (!parsed.success) continue;
    try {
      const acknowledged = preparationReceipt(operation, parsed.data, null, outstanding)
        .preparation!.bindings;
      outstanding = outstanding.filter(
        (binding) =>
          !acknowledged.some(
            (cleaned) =>
              cleaned.itemId === binding.itemId &&
              cleaned.versionId === binding.versionId &&
              cleaned.artifactDigest === binding.artifactDigest
          )
      );
    } catch (error) {
      if (!(error instanceof AppStoreError) || error.code !== 'app_store_receipt_invalid')
        throw error;
      // Incomplete history cannot acknowledge release; keep the original obligation.
    }
  }
  return outstanding;
}

export function scopeCovers(
  scope: AppStorePreparationScope,
  owner: AppStoreOwner,
  target: AppStorePreparationTarget | undefined,
  bindings: AppStorePreparationBinding[] | undefined
): boolean {
  return (
    scope.owner.kind === owner.kind &&
    scope.owner.id === owner.id &&
    sameTarget(target, scope.target) &&
    !!bindings?.length &&
    bindings.every((binding) =>
      scope.supported.some(
        (supported) =>
          supported.itemId === binding.itemId && supported.versionId === binding.versionId
      )
    )
  );
}

/** Storage validates the binding, never the producer's runtime-health claims. */
export function preparationReceipt(
  operation: AppStoreOperation,
  input: AppStoreRealizationEvidence,
  plan?: AppStorePlan | null,
  retainedBindings: AppStorePreparationBinding[] = []
): AppStoreRealizationEvidence {
  // Bound aggregate work before schema parsing clones producer arrays.
  const implementations = input?.preparation?.implementations;
  if (Array.isArray(implementations)) {
    let count = 0;
    for (const implementation of implementations) {
      if (Array.isArray(implementation?.parts)) count += implementation.parts.length;
      if (count > APP_STORE_PREPARATION_BINDING_LIMIT * 64)
        throw new AppStoreError('app_store_receipt_invalid');
    }
  }
  const parsed = appStoreRealizationEvidenceSchema.safeParse(input);
  const receipt = parsed.success ? parsed.data : null;
  const binding = receipt?.preparation;
  if (
    !receipt ||
    !binding ||
    !sameTarget(binding.target, operation.target) ||
    binding.owner.kind !== operation.owner.kind ||
    binding.owner.id !== operation.owner.id ||
    binding.operationId !== operation.id ||
    binding.installationId !== operation.installationId ||
    binding.attempt !== operation.attempt ||
    binding.controlRevision !== operation.controlRevision ||
    binding.planId !== operation.planId ||
    digest(binding.bindings) !== digest(operation.preparationBindings)
  )
    throw new AppStoreError('app_store_receipt_invalid');
  // Derive current obligations from the immutable plan too: retained v2 operations
  // without the newer metadata must not be treated as v1 by omission.
  const planned = plan ? graphBindings(plan.graph) : [];
  const obligations = enrichBindings(binding.bindings, mergeBindings(planned, retainedBindings));
  if (
    planned.some(
      (entry) =>
        !obligations.some(
          (node) => node.itemId === entry.itemId && node.versionId === entry.versionId
        )
    )
  )
    throw new AppStoreError('app_store_receipt_invalid');
  const composed = obligations.some((entry) => entry.components !== undefined);
  if (
    (composed && binding.implementations.some((implementation) => !implementation.parts?.length)) ||
    binding.implementations.reduce(
      (count, implementation) => count + (implementation.parts?.length ?? 0),
      0
    ) >
      APP_STORE_PREPARATION_BINDING_LIMIT * 64
  )
    throw new AppStoreError('app_store_receipt_invalid');
  const acknowledged = binding.implementations.flatMap(
    (implementation) => implementation.parts ?? []
  );
  if (composed || acknowledged.length) {
    const key = (itemId: string, versionId: string, component: string | null) =>
      JSON.stringify([itemId, versionId, component]);
    const expected = new Set(
      obligations.flatMap((entry) =>
        (entry.components?.length
          ? entry.components.map((component) => component.key)
          : [null]
        ).map((component) => key(entry.itemId, entry.versionId, component))
      )
    );
    if (acknowledged.length !== expected.size) throw new AppStoreError('app_store_receipt_invalid');
    for (const part of acknowledged)
      if (!expected.delete(key(part.itemId, part.versionId, part.componentKey)))
        throw new AppStoreError('app_store_receipt_invalid');
    if (expected.size) throw new AppStoreError('app_store_receipt_invalid');
  }
  return receipt;
}

/** Enrich only existing tuples; historical plans never add unrelated obligations. */
function enrichBindings(
  bindings: AppStorePreparationBinding[],
  declarations: AppStorePreparationBinding[]
) {
  return bindings.map((entry) => {
    const declared = declarations.find(
      (node) => node.itemId === entry.itemId && node.versionId === entry.versionId
    );
    if (
      declared &&
      (declared.artifactDigest !== entry.artifactDigest ||
        (entry.components !== undefined &&
          digest(entry.components) !== digest(declared.components)))
    )
      throw new AppStoreError('app_store_receipt_invalid');
    return declared ?? entry;
  });
}
