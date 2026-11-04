import { newEntityId } from '@keeco/ids';
import type {
  AppStoreOperation,
  AppStoreOwner,
  AppStorePreparationScope,
  AppStorePreparationTarget,
  AppStoreRealizationEvidence
} from '@keeco/contracts';
import type { AppStoreInstallations } from '../../packages/app-store/dist/index.js';

/** Explicit trusted target fixture for storage tests; no real host or model readiness claim. */
export const testHost: AppStorePreparationTarget = {
  kind: 'local-device',
  host: 'desktop',
  hostId: newEntityId()
};
const incarnation = newEntityId();
const unsupported = { itemId: newEntityId(), versionId: newEntityId() };

/** Supported versions are explicit fixture intents, including retained cleanup bindings. */
export async function testScope(
  store: AppStoreInstallations,
  owner: AppStoreOwner
): Promise<AppStorePreparationScope> {
  const supported: AppStorePreparationScope['supported'] = [];
  for (const installation of await store.list(owner)) {
    const operation = await store.getOperation(owner, installation.operationId);
    supported.push(
      ...(operation?.preparationBindings ?? []).map(({ itemId, versionId }) => ({
        itemId,
        versionId
      }))
    );
    if (installation.effectiveRevisionId) {
      const effective = await store.getRevision(owner, installation.effectiveRevisionId);
      const plan = effective && (await store.getPlan(owner, effective.planId));
      if (plan)
        supported.push(...plan.graph.map(({ itemId, versionId }) => ({ itemId, versionId })));
    }
  }
  return { owner, target: testHost, supported: supported.length ? supported : [unsupported] };
}

/** Protocol producer fixture only. It never asserts that Cordis or a model actually prepared. */
export function testReceipt(
  operation: AppStoreOperation | null | undefined,
  evidence: AppStoreRealizationEvidence
): AppStoreRealizationEvidence {
  if (!operation?.target || !operation.preparationBindings)
    throw new Error('A targeted fixture operation is required');
  return {
    ...evidence,
    preparation: {
      owner: operation.owner,
      target: operation.target,
      operationId: operation.id,
      installationId: operation.installationId,
      attempt: operation.attempt,
      controlRevision: operation.controlRevision,
      planId: operation.planId,
      bindings: operation.preparationBindings,
      implementations: [
        {
          entryId: 'protocol-fixture',
          name: 'protocol-fixture',
          version: '1',
          abi: 'fixture-only-v1',
          incarnation
        }
      ]
    }
  };
}
