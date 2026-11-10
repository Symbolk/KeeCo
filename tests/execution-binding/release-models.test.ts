import {
  invocationOf,
  type ReleaseConfigurationView,
  type ReleaseSpecView
} from '@keeco/agent-runtime';
import { describe, expect, it } from 'vitest';
import {
  AGENT_IDS,
  bindingOf,
  claimRun,
  digest,
  makeAuthority,
  MODEL_A,
  MODEL_B,
  PLATFORM_REQUIREMENTS,
  refusalOf,
  releaseView,
  submit,
  VIEW_A,
  VIEW_B
} from './fixtures.js';
describe('execution-binding release: release-models', () => {
  it('the release model comes from the configuration closure — not the principal default', async () => {
    const spec: ReleaseSpecView = {
      executionRequirements: PLATFORM_REQUIREMENTS,
      pluginBindings: [],
      dependencyRequirements: [{ id: 'dep_model00001', kind: 'model', revisionDigest: digest(4) }]
    };
    const fixture = makeAuthority({
      release: releaseView({
        spec,
        configuration: {
          models: [
            {
              ...VIEW_B,
              dependencyId: 'dep_model00001',
              modelId: MODEL_B,
              revisionDigest: digest(4)
            }
          ],
          skills: [],
          plugins: []
        }
      })
    });
    const binding = bindingOf(
      await submit(fixture, {
        agent: { agentId: AGENT_IDS.agentId, installationId: AGENT_IDS.installationId }
      })
    );
    // The principal default is MODEL_A; the closure selected MODEL_B — config wins.
    expect(binding.model?.identifier).toBe(MODEL_B);
    expect(fixture.state.modelLog).toEqual([`resolve:${MODEL_B}`]);
  });

  it('preserves the selected catalog across submission, recovery and dispatched invocation', async () => {
    const selected: (string | undefined)[] = [];
    const fixture = makeAuthority({
      release: releaseView({
        spec: {
          executionRequirements: PLATFORM_REQUIREMENTS,
          pluginBindings: [],
          dependencyRequirements: [{ id: 'model', kind: 'model', revisionDigest: digest(4) }]
        },
        configuration: {
          models: [
            { ...VIEW_B, modelId: MODEL_A, dependencyId: 'model', revisionDigest: digest(4) }
          ],
          skills: [],
          plugins: []
        }
      }),
      deps: () => ({
        model: {
          async defaultIdentifier() {
            throw new Error('Published model has no default fallback');
          },
          async resolveAuthorized(_principal, _identifier, catalogId) {
            selected.push(catalogId ?? undefined);
            return catalogId === VIEW_B.modelCatalogId ? VIEW_B : VIEW_A;
          }
        }
      })
    });
    const agent = { agentId: AGENT_IDS.agentId, installationId: AGENT_IDS.installationId };
    const claim = await claimRun(fixture, { agent });
    const binding = claim.run.binding!;
    expect(binding.model?.modelCatalogId).toBe(VIEW_B.modelCatalogId);
    expect(bindingOf(await submit(fixture, { existing: binding, agent }))).toEqual(binding);
    expect(await fixture.authority.revalidateForDispatch(claim)).toEqual({ ok: true });
    const invocation = invocationOf(claim, { id: 'attempt-recovered', generation: 2 });
    expect(invocation.modelCatalogId).toBe(VIEW_B.modelCatalogId);
    expect(invocation.modelIdentifier).toBe(MODEL_A);
    expect(selected).toEqual([VIEW_B.modelCatalogId, VIEW_B.modelCatalogId, VIEW_B.modelCatalogId]);
  });

  it('refuses a declared Agent dependency instead of silently dropping it', async () => {
    const fixture = makeAuthority({
      release: releaseView({
        spec: {
          executionRequirements: PLATFORM_REQUIREMENTS,
          pluginBindings: [],
          dependencyRequirements: [{ id: 'delegate', kind: 'agent', revisionDigest: digest(4) }]
        }
      })
    });
    const refusal = refusalOf(
      await submit(fixture, {
        agent: {
          agentId: AGENT_IDS.agentId,
          installationId: AGENT_IDS.installationId
        }
      })
    );
    expect(refusal.reason).toBe('missing_service');
    expect(refusal.message).toContain('Agent dependency');
    expect(fixture.state.modelLog).toEqual([]);
  });

  it('refuses a model-dependent release without a closure or entry — never the default', async () => {
    const spec: ReleaseSpecView = {
      executionRequirements: PLATFORM_REQUIREMENTS,
      pluginBindings: [],
      dependencyRequirements: [{ id: 'dep_model00001', kind: 'model', revisionDigest: digest(4) }]
    };
    const agent = { agentId: AGENT_IDS.agentId, installationId: AGENT_IDS.installationId };
    const noClosure = makeAuthority({ release: releaseView({ spec }) });
    expect(refusalOf(await submit(noClosure, { agent })).reason).toBe('missing_service');
    const noEntry = makeAuthority({
      release: releaseView({
        spec,
        configuration: { models: [], skills: [], plugins: [] }
      })
    });
    const refusal = refusalOf(await submit(noEntry, { agent }));
    expect(refusal.reason).toBe('missing_service');
    expect(refusal.message).toContain('dep_model00001');
    // The default model was never consulted as a fallback.
    expect(noEntry.state.modelLog).toEqual([]);
  });

  it.each([
    'modelCatalogId',
    'routeId',
    'providerId',
    'routeProtocol',
    'upstreamModelId',
    'providerBaseUrl'
  ] as const)('refuses published model %s drift before admitting a new run', async (field) => {
    const configuration: ReleaseConfigurationView = {
      models: [{ ...VIEW_B, dependencyId: 'model', modelId: MODEL_B, revisionDigest: digest(4) }],
      skills: [],
      plugins: []
    };
    const fixture = makeAuthority({
      release: releaseView({
        spec: {
          executionRequirements: PLATFORM_REQUIREMENTS,
          pluginBindings: [],
          dependencyRequirements: [{ id: 'model', kind: 'model', revisionDigest: digest(4) }]
        },
        configuration
      })
    });
    fixture.state.resolvedViews.set(MODEL_B, { ...VIEW_B, [field]: `${VIEW_B[field]}-changed` });
    expect(
      refusalOf(
        await submit(fixture, {
          agent: { agentId: AGENT_IDS.agentId, installationId: AGENT_IDS.installationId }
        })
      ).reason
    ).toBe('model_route_drift');
    expect(fixture.state.modelCalls).toHaveLength(0);
  });

  it('refuses a mismatched model revision and ambiguous model dependencies', async () => {
    const configuration: ReleaseConfigurationView = {
      models: [{ ...VIEW_B, dependencyId: 'model', modelId: MODEL_B, revisionDigest: digest(5) }],
      skills: [],
      plugins: []
    };
    for (const dependencies of [
      [{ id: 'model', kind: 'model', revisionDigest: digest(4) }],
      [
        { id: 'model', kind: 'model', revisionDigest: digest(5) },
        { id: 'second', kind: 'model', revisionDigest: digest(5) }
      ]
    ]) {
      const fixture = makeAuthority({
        release: releaseView({
          spec: {
            executionRequirements: PLATFORM_REQUIREMENTS,
            pluginBindings: [],
            dependencyRequirements: dependencies
          },
          configuration
        })
      });
      expect(
        refusalOf(
          await submit(fixture, {
            agent: { agentId: AGENT_IDS.agentId, installationId: AGENT_IDS.installationId }
          })
        ).reason
      ).toBe('missing_service');
      expect(fixture.state.modelLog).toEqual([]);
    }
  });
});
