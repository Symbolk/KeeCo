import {
  AgentAuthoringService,
  AgentLifecycleService,
  NativeAgentBuildService,
  AgentAdmissionService,
  CandidateConfigurationService,
  CandidatePluginResolutionService,
  type AgentPlatformStore
} from '@keeco/agent-platform';
import { CreatorRegistry, CreatorService, type CreatorStore } from '@keeco/creator-runtime';
import { agentCreatorContribution, createCreatorAgentDomain } from '@keeco/agent-creator';
import { createCreatorAgentOriginReader } from '@keeco/execution-plane';

/** Actual Creator and Agent draft services. No model or publication path is executed. */
export function creatorNativeHost(jobs: CreatorStore, store: AgentPlatformStore) {
  const registry = new CreatorRegistry();
  registry.register(agentCreatorContribution());
  const agents = new AgentAuthoringService(store);
  let allowed = true;
  const authorize = async () => {
    if (!allowed) throw new Error('creator_current_permission_denied');
  };
  const domain = createCreatorAgentDomain({
    agents,
    lifecycle: new AgentLifecycleService(store),
    build: new NativeAgentBuildService(store, async () => allowed),
    admission: new AgentAdmissionService(
      store,
      new CandidateConfigurationService(store, {
        models: {
          resolveModelRevision: async () => {
            throw new Error('No models in this persistence test');
          }
        },
        dependencies: {
          resolveDependencyRevision: async () => {
            throw new Error('No dependencies in this persistence test');
          }
        }
      }),
      async () => allowed
    ),
    plugins: new CandidatePluginResolutionService(store),
    authorize,
    creationOrigin: createCreatorAgentOriginReader(jobs, authorize),
    resources: { resolve: async () => ({ plugins: [], skills: [] }), validate: authorize },
    test: async () => {
      throw new Error('No model execution in this test');
    },
    verifySkillPublication: async () => {
      throw new Error('No publication in this test');
    }
  });
  const service = new CreatorService({
    registry,
    store: jobs,
    authorize,
    domains: { agent: domain, skill: domain }
  });
  return {
    registry,
    service: () => service,
    catalog: async () => ({}),
    agents,
    revoke: () => {
      allowed = false;
    }
  };
}
