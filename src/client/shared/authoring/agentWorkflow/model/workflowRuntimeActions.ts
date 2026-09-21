import type { WorkflowHumanTaskView, WorkflowWaitSubscriptionView } from '@tlaic/shared/api';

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
  return {
    key: `manual-signal:${hex.slice(0, 32)}`,
    digest: `sha256:${hex}`
  };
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
    digest: `sha256:${hex}`
  };
}

async function sha256Hex(values: Record<string, string | number | boolean>): Promise<string> {
  if (!globalThis.crypto?.subtle) {
    throw new Error('当前浏览器不支持安全摘要，无法提交这次操作');
  }
  const canonical = JSON.stringify(
    Object.fromEntries(Object.entries(values).sort(([left], [right]) => left.localeCompare(right)))
  );
  const digest = await globalThis.crypto.subtle.digest(
    'SHA-256',
    new TextEncoder().encode(canonical)
  );
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('');
}
