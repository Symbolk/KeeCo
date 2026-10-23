import { nextAgentStepDecision } from './agent-step.js';
import { GraphDriver } from './driver.js';
import type { GraphPlan } from './plan-types.js';

/** Pure graph evaluation. Only the host can provide a compiled, sealed plan.
 * Model transport, grants, credentials and the durable ledger stay in the broker. */
export function run(input: Record<string, unknown>): Record<string, unknown> {
  const operation = input['operation'];
  const args = input['args'];
  if (!Array.isArray(args)) throw new Error('graph_sandbox_input_invalid');
  if (operation === 'agentStep')
    return { value: nextAgentStepDecision(...(args as Parameters<typeof nextAgentStepDecision>)) };
  const driver = new GraphDriver(input['plan'] as GraphPlan);
  switch (operation) {
    case 'initial':
      return { value: driver.initial(...(args as Parameters<GraphDriver['initial']>)) };
    case 'rebase':
      return { value: driver.rebase(...(args as Parameters<GraphDriver['rebase']>)) };
    case 'advance':
      return { value: driver.advance(...(args as Parameters<GraphDriver['advance']>)) };
    case 'accept':
      return { value: driver.accept(...(args as Parameters<GraphDriver['accept']>)) };
    case 'pendingRequests':
      return {
        value: driver.pendingRequests(...(args as Parameters<GraphDriver['pendingRequests']>))
      };
    default:
      throw new Error('graph_sandbox_operation_invalid');
  }
}
