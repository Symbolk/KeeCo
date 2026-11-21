import type { WorkflowNodeRuntimeState } from '../model/workflowExecutionPresentation';

export interface WorkflowRuntimeNodeStore {
  get: (nodeId: string) => WorkflowNodeRuntimeState | undefined;
  subscribe: (nodeId: string, listener: () => void) => () => void;
  replace: (nodes: ReadonlyMap<string, WorkflowNodeRuntimeState>) => void;
}

/**
 * Keep runtime polling local to the nodes that actually changed. Snapshot
 * builders intentionally return fresh maps, so a plain React context would
 * otherwise rerender every node once per poll.
 */
export function createWorkflowRuntimeNodeStore(
  initialNodes: ReadonlyMap<string, WorkflowNodeRuntimeState>
): WorkflowRuntimeNodeStore {
  let nodes = new Map(initialNodes);
  const listeners = new Map<string, Set<() => void>>();

  return {
    get(nodeId) {
      return nodes.get(nodeId);
    },
    subscribe(nodeId, listener) {
      const nodeListeners = listeners.get(nodeId) ?? new Set();
      nodeListeners.add(listener);
      listeners.set(nodeId, nodeListeners);
      return () => {
        nodeListeners.delete(listener);
        if (nodeListeners.size === 0) listeners.delete(nodeId);
      };
    },
    replace(nextNodes) {
      const changedNodeIds = new Set<string>();
      const stabilizedNodes = new Map<string, WorkflowNodeRuntimeState>();
      for (const [nodeId, next] of nextNodes) {
        const current = nodes.get(nodeId);
        if (current && sameWorkflowNodeRuntimeState(current, next)) {
          stabilizedNodes.set(nodeId, current);
          continue;
        }
        stabilizedNodes.set(nodeId, next);
        changedNodeIds.add(nodeId);
      }
      for (const nodeId of nodes.keys()) {
        if (!nextNodes.has(nodeId)) changedNodeIds.add(nodeId);
      }
      nodes = stabilizedNodes;
      for (const nodeId of changedNodeIds) {
        for (const listener of [...(listeners.get(nodeId) ?? [])]) listener();
      }
    }
  };
}

function sameWorkflowNodeRuntimeState(
  left: WorkflowNodeRuntimeState,
  right: WorkflowNodeRuntimeState
): boolean {
  return (
    left.status === right.status &&
    left.attemptNumber === right.attemptNumber &&
    left.nodeRunId === right.nodeRunId &&
    left.pathId === right.pathId &&
    left.iteration === right.iteration &&
    left.failureCode === right.failureCode &&
    left.latencyMillis === right.latencyMillis &&
    sameFlatRecord(left.usage, right.usage) &&
    sameFlatRecord(left.io, right.io) &&
    Object.is(left.output, right.output)
  );
}

function sameFlatRecord(left: object | undefined, right: object | undefined): boolean {
  if (left === right) return true;
  if (!left || !right) return false;
  const leftEntries = Object.entries(left);
  const rightEntries = Object.entries(right);
  if (leftEntries.length !== rightEntries.length) return false;
  return leftEntries.every(([key, value]) =>
    Object.is(value, (right as Record<string, unknown>)[key])
  );
}
