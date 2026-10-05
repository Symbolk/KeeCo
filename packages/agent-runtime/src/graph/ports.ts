import type { NodeSpec } from '@keeco/contracts/graph-definition';

export function graphControlInputs(node: NodeSpec): string[] {
  switch (node.kind) {
    case 'Start':
      return [];
    case 'Loop':
    case 'Batch':
    case 'ToolLoop':
      return ['control', 'continue'];
    case 'Join':
      return [...node.config.join.branches];
    default:
      return ['control'];
  }
}

export function graphControlOutputs(node: NodeSpec): string[] {
  let ports: string[];
  switch (node.kind) {
    case 'End':
      return [];
    case 'Condition':
      ports = [
        ...node.config.condition.branches.map(({ name }) => name),
        node.config.condition.defaultPort
      ];
      break;
    case 'Router':
      ports = [
        ...node.config.router.routes.map(({ name }) => name),
        node.config.router.defaultPort
      ];
      break;
    case 'IntentDetector':
      ports = [
        ...node.config.intentDetector.intents.map(({ name }) => name),
        node.config.intentDetector.defaultPort
      ];
      break;
    case 'Loop':
    case 'Batch':
    case 'ToolLoop':
      ports = ['body', 'done'];
      break;
    case 'Parallel':
      ports = [...node.config.parallel.branches];
      break;
    case 'Wait':
    case 'HumanApproval':
    case 'EventReceive':
    case 'Question':
      ports = ['success', 'timeout'];
      break;
    default:
      ports = ['success'];
  }
  if (node.failurePolicy.mode === 'errorPort') ports.push('error');
  return ports;
}

export function isGraphLoop(node: NodeSpec): boolean {
  return node.kind === 'Loop' || node.kind === 'Batch' || node.kind === 'ToolLoop';
}

export function graphJoinBranches(node: NodeSpec): string[] | undefined {
  switch (node.kind) {
    case 'Parallel':
    case 'Condition':
    case 'Router':
    case 'IntentDetector':
    case 'Wait':
    case 'HumanApproval':
    case 'EventReceive':
    case 'Question':
      return graphControlOutputs(node);
    default:
      return undefined;
  }
}
