import { newEntityId } from '@keeco/ids';
import {
  BenchmarkRegistry,
  EvaluationService,
  MemoryEvaluationStore,
  evaluationDigest as digest,
  type BenchmarkContribution,
  type EvaluationRequest
} from '@keeco/evaluation';
export async function evaluationFixture(options: { finalFails?: boolean; maxCalls?: number } = {}) {
  const store = new MemoryEvaluationStore(),
    registry = new BenchmarkRegistry();
  const seen: Parameters<BenchmarkContribution['executeTrial']>[0][] = [];
  const contribution: BenchmarkContribution = {
    key: 'protocol-fixture',
    pin: { plugin: 'fixture', version: '1', digest: digest('code'), configDigest: digest(options) },
    descriptor: {
      name: 'Protocol fixture (not a capability score)',
      kinds: ['skill'],
      metric: 'reward',
      source: 'fixture'
    },
    resolve: async () => [
      {
        name: 'fixture',
        repeats: 1,
        minimumScore: 1,
        limitations: ['protocol test only'],
        budget: {
          maxTrials: 100,
          maxModelCalls: options.maxCalls ?? 100,
          maxCallsPerTrial: 2,
          maxWallTimeMs: 10000
        },
        tasks: ['development', 'final'].map((purpose) => ({
          key: `${purpose}-secret`,
          digest: digest(purpose),
          environmentDigest: digest('environment'),
          verifierDigest: digest('verifier'),
          purpose: purpose as 'development' | 'final'
        }))
      }
    ],
    preflight: async () => {},
    executeTrial: async (input) => {
      seen.push(input);
      await input.authorize();
      await input.onPhase?.('executing');
      const response = await input.call([input.candidate.instruction], input.task.key);
      await input.onPhase?.('verifying');
      const passed =
        input.candidate.instruction === 'fixed' &&
        !(options.finalFails && input.task.purpose === 'final');
      return {
        reward: passed ? 1 : 0,
        passed,
        modelFingerprint: response.modelFingerprint,
        totalTokens: response.totalTokens,
        artifacts: [{ path: 'native-result.json', digest: digest('result'), bytes: 20 }],
        runtime: 'protocol-fixture',
        environment: {}
      };
    }
  };
  const disable = registry.register(contribution),
    service = new EvaluationService(registry, store);
  const plan = (await service.catalog())[0]!;
  const actor = { tenantId: newEntityId(), userId: newEntityId(), sessionId: newEntityId() };
  const request: EvaluationRequest = {
    actor,
    parentId: newEntityId(),
    lineageId: newEntityId(),
    plan,
    candidate: {
      digest: digest('fixed'),
      instruction: 'fixed',
      snapshotDigest: digest('snapshot')
    },
    purpose: 'development',
    signal: new AbortController().signal,
    authorize: async () => {},
    call: async () => ({ content: '{}', totalTokens: 4, modelFingerprint: 'fixed-model' })
  };
  return { store, registry, contribution, disable, service, plan, actor, request, seen };
}
