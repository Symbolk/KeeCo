import type { ModelCatalogStore } from './catalog/port.js';
import { CatalogError } from './catalog/types.js';
import {
  resolveAuthorizedModelById,
  type ModelAccessPolicy,
  type ModelPrincipal
} from './resolver.js';

/** One default policy for UI previews, Session admission and ad-hoc execution.
 * A saved but revoked model is deliberately not replaced: authorization at
 * admission must explain the failure instead of using another resource. */
export async function resolveDefaultModelIdentifier(
  store: ModelCatalogStore,
  policy: ModelAccessPolicy,
  principal: ModelPrincipal
): Promise<string | null> {
  const preference = await store.getPreference(principal.tenantId, principal.userId, 'personal');
  if (preference && preference.defaultModelId !== 'auto') return preference.defaultModelId;
  const subjects = (await policy.subjects?.(principal)) ?? [principal];
  const candidates = (
    await Promise.all(
      subjects.map((subject) => store.listModels(subject.tenantId, { status: 'enabled' }))
    )
  ).flat();
  candidates.sort((left, right) => left.id.localeCompare(right.id));
  for (const model of candidates) {
    try {
      await resolveAuthorizedModelById(store, policy, principal, model.id);
      return model.id;
    } catch (error) {
      if (!(error instanceof CatalogError)) throw error;
    }
  }
  return null;
}
