import type {
  PluginCatalogItem,
  PluginPolicyRevision,
  PluginSelectionMode,
  PluginSlotIntent,
  PluginViolation,
  ExactOfferRef,
  ResolvedPluginSelection
} from '../api/pluginMarket';

export interface PluginSlotDraft {
  mode: PluginSelectionMode;
  explicitOffers: ExactOfferRef[];
}

export type PluginCompositionDraft = Record<string, PluginSlotDraft>;

export function exactOfferKey(reference: ExactOfferRef): string {
  return `${reference.offerId}@${reference.revisionId}#${reference.digest}`;
}

export function createCompositionDraft(
  policy: PluginPolicyRevision,
  selection?: ResolvedPluginSelection
): PluginCompositionDraft {
  const selected = new Map(selection?.slots.map((slot) => [slot.slotId, slot]));
  return Object.fromEntries(
    policy.slots.map((slot) => {
      const current = selected.get(slot.slotId);
      return [
        slot.slotId,
        {
          mode: current?.mode ?? 'inherit',
          explicitOffers:
            current?.mode === 'explicit'
              ? current.selections.map((item) => ({ ...item.offer }))
              : []
        }
      ];
    })
  );
}

export function setSlotMode(
  draft: PluginCompositionDraft,
  slotId: string,
  mode: PluginSelectionMode
): PluginCompositionDraft {
  const current = draft[slotId] ?? { mode: 'inherit', explicitOffers: [] };
  return { ...draft, [slotId]: { ...current, mode } };
}

export function setSlotExplicitOffers(
  draft: PluginCompositionDraft,
  slotId: string,
  offers: ExactOfferRef[]
): PluginCompositionDraft {
  const current = draft[slotId] ?? { mode: 'explicit', explicitOffers: [] };
  return {
    ...draft,
    [slotId]: {
      mode: current.mode,
      explicitOffers: deduplicateOffers(offers)
    }
  };
}

export function draftIntents(
  policy: PluginPolicyRevision,
  draft: PluginCompositionDraft
): PluginSlotIntent[] {
  return policy.slots.map((slot) => {
    const value = draft[slot.slotId] ?? { mode: 'inherit', explicitOffers: [] };
    return {
      slotId: slot.slotId,
      mode: value.mode,
      offers: value.mode === 'explicit' ? value.explicitOffers.map((offer) => ({ ...offer })) : []
    };
  });
}

export function effectiveDraftOffers(
  policy: PluginPolicyRevision,
  draft: PluginCompositionDraft
): Map<string, ExactOfferRef[]> {
  return new Map(
    policy.slots.map((slot) => {
      const value = draft[slot.slotId] ?? { mode: 'inherit', explicitOffers: [] };
      const offers =
        value.mode === 'inherit'
          ? slot.defaults
          : value.mode === 'explicit'
            ? value.explicitOffers
            : [];
      return [slot.slotId, offers.map((offer) => ({ ...offer }))];
    })
  );
}

export function validateCompositionDraft(
  policy: PluginPolicyRevision,
  draft: PluginCompositionDraft,
  catalog: PluginCatalogItem[]
): PluginViolation[] {
  const effective = effectiveDraftOffers(policy, draft);
  const availability = new Map(
    catalog.map((item) => [exactOfferKey(item.latestKnown), item.availability?.status ?? 'unknown'])
  );
  const violations: PluginViolation[] = [];
  for (const slot of policy.slots) {
    const mode = draft[slot.slotId]?.mode ?? 'inherit';
    const selected = effective.get(slot.slotId) ?? [];
    if (mode === 'disabled' && slot.minSelections > 0) {
      violations.push({
        code: 'explicit_disabled_forbidden',
        slotId: slot.slotId,
        message: 'A required slot cannot be disabled.'
      });
    } else if (selected.length < slot.minSelections || selected.length > slot.maxSelections) {
      violations.push({
        code: 'cardinality_violation',
        slotId: slot.slotId,
        message: `Select between ${slot.minSelections} and ${slot.maxSelections} plugins.`
      });
    }
    for (const offer of selected) {
      const status = availability.get(exactOfferKey(offer));
      if (status && status !== 'available') {
        violations.push({
          code: mode === 'inherit' ? 'default_unavailable' : 'explicit_selection_unavailable',
          slotId: slot.slotId,
          offerRef: offer,
          message: 'A selected plugin is not currently available.'
        });
      }
    }
  }
  const selectedTargets = new Set(
    [...effective].flatMap(([slotId, offers]) =>
      offers.map((offer) => `${slotId}\u0000${exactOfferKey(offer)}`)
    )
  );
  for (const rule of policy.conflictRules) {
    if (selectedTargets.has(targetKey(rule.left)) && selectedTargets.has(targetKey(rule.right))) {
      violations.push({
        code: 'conflict',
        slotId: rule.left.slotId,
        ruleId: rule.ruleId,
        offerRef: rule.left.offer,
        message: 'Selected plugins conflict.'
      });
    }
  }
  for (const rule of policy.dependencyRules) {
    if (
      selectedTargets.has(targetKey(rule.selected)) &&
      !selectedTargets.has(targetKey(rule.requires))
    ) {
      violations.push({
        code: rule.autoSelect ? 'dependency_pending' : 'dependency_missing',
        slotId: rule.requires.slotId,
        ruleId: rule.ruleId,
        offerRef: rule.requires.offer,
        message: rule.autoSelect
          ? 'The server will add this exact dependency during preview.'
          : 'A required plugin dependency is missing.'
      });
    }
  }
  return deduplicateViolations(violations);
}

function targetKey(target: { slotId: string; offer: ExactOfferRef }): string {
  return `${target.slotId}\u0000${exactOfferKey(target.offer)}`;
}

function deduplicateOffers(offers: ExactOfferRef[]): ExactOfferRef[] {
  return [...new Map(offers.map((offer) => [exactOfferKey(offer), { ...offer }])).values()];
}

function deduplicateViolations(violations: PluginViolation[]): PluginViolation[] {
  return [
    ...new Map(
      violations.map((item) => [
        `${item.code}\u0000${item.slotId ?? ''}\u0000${item.ruleId ?? ''}\u0000${item.offerRef ? exactOfferKey(item.offerRef) : ''}`,
        item
      ])
    ).values()
  ];
}
