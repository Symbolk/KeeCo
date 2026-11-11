import type { WorkflowHumanTaskView, WorkflowWaitSubscriptionView } from '@keeco/shared/api';
import { sha256Hex as digestBytes } from '../../../../shared/crypto/sha256';

export interface WorkflowRuntimeActionEvidence {
  key: string;
  digest: string;
}

type EventWaitEvidenceSource = Omit<
  Pick<WorkflowWaitSubscriptionView, 'executionId' | 'id' | 'subscriptionKey' | 'version'>,
  'subscriptionKey'
> & { subscriptionKey: string };

type HumanTaskEvidenceSource = Pick<
  WorkflowHumanTaskView,
  'executionId' | 'id' | 'policyRef' | 'version'
>;

export async function createEventSignalEvidence(
  wait: EventWaitEvidenceSource
): Promise<WorkflowRuntimeActionEvidence> {
  const hex = await sha256Hex({
    action: 'signal-event-wait',
    executionId: wait.executionId,
    subscriptionId: wait.id,
    subscriptionKey: wait.subscriptionKey,
    expectedVersion: wait.version
  });
  const key = `manual-signal:${hex.slice(0, 32)}`;
  return { key, digest: `sha256:${await sha256Hex({ signalKey: key })}` };
}

export async function createHumanTaskDecisionEvidence(
  task: HumanTaskEvidenceSource,
  approved: boolean
): Promise<WorkflowRuntimeActionEvidence> {
  const decision = approved ? 'approve' : 'reject';
  const hex = await sha256Hex({
    action: 'decide-human-task',
    decision,
    executionId: task.executionId,
    humanTaskId: task.id,
    policyRef: task.policyRef,
    expectedVersion: task.version
  });
  return {
    key: `human-decision:${decision}:${hex.slice(0, 24)}`,
    digest: `sha256:${await sha256Hex({ approved })}`
  };
}

async function sha256Hex(values: Record<string, string | number | boolean>): Promise<string> {
  const canonical = JSON.stringify(
    Object.fromEntries(Object.entries(values).sort(([left], [right]) => left.localeCompare(right)))
  );
  return digestBytes(new TextEncoder().encode(canonical));
}
