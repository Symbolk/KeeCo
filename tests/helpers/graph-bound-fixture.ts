import type {
  InstalledReleaseView,
  ExecutionPrincipal,
  ResolvedModelView
} from '@keeco/agent-runtime';
import type { ModelParameters } from '@keeco/contracts/graph-definition';
import {
  encodeGraphValue,
  graphObject,
  parseGraphValue,
  type GraphExecutionPort,
  type GraphPlan
} from '@keeco/agent-runtime/graph';
import { baseNode, compile, definition, edge, end, ref, start } from './graph-driver-fixtures.js';

export const graphPrincipal: ExecutionPrincipal = {
  tenantId: 'graph-person',
  workspaceId: 'default',
  subject: { kind: 'user', id: 'person-fixture' },
  source: 'http-session',
  delegatedBy: null
};
export const graphAgent = { agentId: 'agent-fixture', installationId: 'installation-fixture' };
export const graphDigest = (digit: string) => `sha256:${digit.repeat(64)}`;

export function twoModelPlan(parameters?: ModelParameters): GraphPlan {
  const source = definition(
    [
      start(),
      ...['first', 'second'].map((id) => ({
        ...baseNode(id),
        kind: 'ModelCall' as const,
        config: {
          modelCall: {
            modelDependencyId: id,
            ...(id === 'first' && parameters ? { parameters } : {})
          }
        },
        inputs: [
          {
            name: 'input',
            schemaRef: '#/schemas/text',
            expression: ref(id === 'first' ? 'start.value' : 'first.value')
          }
        ],
        outputs: [{ name: 'value', schemaRef: '#/schemas/text' }]
      })),
      end(ref('second.value'))
    ],
    [edge('start', 'first'), edge('first', 'second'), edge('second', 'end')]
  );
  source.dependencyRequirements = ['first', 'second'].map((id, index) => ({
    id,
    kind: 'model',
    revisionDigest: graphDigest(String(index + 1))
  }));
  return compile(source);
}

/** Publication/approval are explicit fixture facts, never real admission evidence. */
export function graphReleaseFixture(
  plan: GraphPlan,
  models: ResolvedModelView[]
): InstalledReleaseView & {
  graph: NonNullable<InstalledReleaseView['graph']>;
  configuration: NonNullable<InstalledReleaseView['configuration']>;
} {
  return {
    installation: { id: graphAgent.installationId, version: 1, releaseId: 'release-fixture' },
    release: {
      id: 'release-fixture',
      revisionId: 'revision-fixture',
      revisionDigest: graphDigest('3')
    },
    revision: {
      id: 'revision-fixture',
      revisionDigest: graphDigest('3'),
      candidateId: 'candidate-fixture'
    },
    candidate: {
      id: 'candidate-fixture',
      candidateDigest: graphDigest('4'),
      behaviorDigest: graphDigest('5'),
      compilerVersion: 'fixture/v1'
    },
    decision: { id: 'decision-fixture' },
    spec: plan.definition,
    graph: {
      plan,
      artifactRevisionDigest: graphDigest('6'),
      runtimeRequirements: {
        deploymentTarget: 'platform',
        sandboxProvider: null,
        networkPolicy: null
      }
    },
    configuration: {
      models: models.map((model, index) => ({
        ...model,
        modelId: 'same-name',
        dependencyId: index === 0 ? 'first' : 'second',
        revisionDigest: graphDigest(String(index + 1))
      })),
      skills: [],
      plugins: []
    }
  };
}

/** Node adapter fixture: it does not stand in for the full ModelCall/AgentStep product contract. */
export function graphExecutionFixture(plan: GraphPlan): GraphExecutionPort {
  return {
    async load(run) {
      return { plan, input: parseGraphValue(run.input.prompt) };
    },
    async prepare(request) {
      return {
        kind: 'model',
        capabilityId: 'model.generate',
        capabilityVersion: '1.0.0',
        sideEffect: 'none',
        deadlineAt: null,
        input: {
          transcript: [{ role: 'user', content: JSON.parse(encodeGraphValue(request.input)) }],
          tools: [],
          round: 0
        }
      };
    },
    decode(_request, call) {
      return {
        port: 'success',
        outputs: graphObject([['value', parseGraphValue(JSON.stringify(call.result?.content))]])
      };
    }
  };
}
