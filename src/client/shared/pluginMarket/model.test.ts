import { describe, expect, it } from 'vitest';
import type { PluginCatalogItem, PluginPolicyRevision, ExactOfferRef } from '../api/pluginMarket';
import {
  createCompositionDraft,
  draftIntents,
  setSlotExplicitOffers,
  setSlotMode,
  validateCompositionDraft
} from './model';

const digest = 'sha256:' + 'a'.repeat(64);
const offer = (id: string): ExactOfferRef => ({ offerId: id, revisionId: 'revision-1', digest });
const policy: PluginPolicyRevision = {
  schemaVersion: 'plugin-market/v1',
  ref: { policyId: 'policy-1', revisionId: 'revision-1', digest },
  consumerKind: 'agent',
  slots: [
    {
      slotId: 'model',
      contract: 'harness.model.v1',
      assemblyClass: 'structural',
      minSelections: 1,
      maxSelections: 1,
      defaults: [offer('model-default')],
      runtimeAttachable: false
    },
    {
      slotId: 'tools',
      contract: 'harness.tool.v1',
      assemblyClass: 'execution_extension',
      minSelections: 0,
      maxSelections: 2,
      defaults: [],
      runtimeAttachable: true
    }
  ],
  conflictRules: [
    {
      ruleId: 'conflict-1',
      left: { slotId: 'tools', offer: offer('tool-a') },
      right: { slotId: 'tools', offer: offer('tool-b') }
    }
  ],
  dependencyRules: []
};

describe('Plugin Market composition draft', () => {
  it('preserves an explicit draft while switching through inherit and disabled', () => {
    let draft = createCompositionDraft(policy);
    draft = setSlotExplicitOffers(draft, 'tools', [offer('tool-a')]);
    draft = setSlotMode(draft, 'tools', 'explicit');
    draft = setSlotMode(draft, 'tools', 'disabled');
    draft = setSlotMode(draft, 'tools', 'inherit');
    draft = setSlotMode(draft, 'tools', 'explicit');

    expect(draftIntents(policy, draft)).toContainEqual({
      slotId: 'tools',
      mode: 'explicit',
      offers: [offer('tool-a')]
    });
  });

  it('keeps inherit, explicit and disabled distinct on the wire', () => {
    let draft = createCompositionDraft(policy);
    draft = setSlotMode(draft, 'model', 'inherit');
    draft = setSlotMode(draft, 'tools', 'disabled');
    expect(draftIntents(policy, draft)).toEqual([
      { slotId: 'model', mode: 'inherit', offers: [] },
      { slotId: 'tools', mode: 'disabled', offers: [] }
    ]);
  });

  it('reports cardinality, conflicts and unavailable exact offers near their slots', () => {
    let draft = createCompositionDraft(policy);
    draft = setSlotMode(draft, 'model', 'disabled');
    draft = setSlotMode(draft, 'tools', 'explicit');
    draft = setSlotExplicitOffers(draft, 'tools', [offer('tool-a'), offer('tool-b')]);
    const catalog: PluginCatalogItem[] = [
      catalogItem('tool-a', 'available'),
      catalogItem('tool-b', 'degraded')
    ];
    expect(validateCompositionDraft(policy, draft, catalog).map((item) => item.code)).toEqual(
      expect.arrayContaining([
        'explicit_disabled_forbidden',
        'explicit_selection_unavailable',
        'conflict'
      ])
    );
  });
});

function catalogItem(
  id: string,
  status: NonNullable<PluginCatalogItem['availability']>['status']
): PluginCatalogItem {
  return {
    display: { name: id, summary: '', providerName: '', icon: '', abilities: [], labels: {} },
    latestKnown: offer(id),
    source: 'plugin',
    contract: 'harness.tool.v1',
    assemblyClass: 'execution_extension',
    availability: {
      offer: offer(id),
      status,
      sourceRevisionId: 'source-1',
      sourceRevisionDigest: digest,
      observedAt: '2026-08-26T00:00:00Z',
      reasonCode: 'ready',
      observationDigest: digest
    },
    createdAt: '2026-08-26T00:00:00Z'
  };
}
