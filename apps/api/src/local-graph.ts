import { AgentPlatformError } from '@keeco/plugins/builtin/agents';
import type { AgentRunService, AgentPinAuthority } from '@keeco/agent-runtime';
import type { GraphPlan } from '@keeco/agent-runtime/graph';
import type { SqliteDatabase } from '@keeco/storage';
import { SqliteGraphWaitPersistence } from './local-graph-waits.js';
import {
  GraphWaitInteractions,
  NativeGraphExecutionPort,
  assertExecutableGraphPlan,
  graphRuntimeRequirements
} from '@keeco/execution-plane';

/** Conformance is the actually assembled node set; unsupported waits cannot be published as runnable. */
export function assertLocalGraphPlan(plan: GraphPlan) {
  assertExecutableGraphPlan(plan);
  graphRuntimeRequirements(plan.definition.executionRequirements);
  for (const kind of plan.requiredNodeKinds)
    if (['EventReceive', 'Question', 'HumanApproval'].includes(kind))
      throw new AgentPlatformError(
        'native_execution_unsupported',
        `Graph interaction ${kind} is not assembled on this host.`
      );
}
export function createLocalGraphPort(options: {
  db: SqliteDatabase;
  pins: AgentPinAuthority;
  debug?: import('@keeco/agent-runtime').AgentDebugAuthority;
  sessionComposition?: import('@keeco/execution-plane').GraphSessionCompositionPort | undefined;
  runs(): Promise<AgentRunService | null>;
}) {
  const waits = new GraphWaitInteractions(new SqliteGraphWaitPersistence(options.db));
  return new NativeGraphExecutionPort({
    agentPins: options.pins,
    ...(options.sessionComposition ? { sessionComposition: options.sessionComposition } : {}),
    ...(options.debug ? { agentDebug: options.debug } : {}),
    interactions: {
      async poll(request, run, call, context) {
        if (call?.status === 'unknown') return { kind: 'waiting' };
        if (['EventReceive', 'Question', 'HumanApproval'].includes(request.node.kind))
          throw new AgentPlatformError(
            'native_execution_unsupported',
            'Graph interaction authority is unavailable.'
          );
        return waits.poll(request, run, call, context);
      }
    },
    prepareAgentModel: async (...args) => {
      const runs = await options.runs();
      if (!runs) throw new Error('graph_execution_unavailable');
      return runs.prepareGraphAgentModel(...args);
    }
  });
}
