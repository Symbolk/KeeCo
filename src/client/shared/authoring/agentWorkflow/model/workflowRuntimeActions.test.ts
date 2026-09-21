import { describe, expect, it } from 'vitest';
import {
  createEventSignalEvidence,
  createHumanTaskDecisionEvidence
} from './workflowRuntimeActions';

const wait = {
  executionId: 'execution-1',
  id: 'wait-1',
  subscriptionKey: 'customer.reply',
  version: 3
};

const humanTask = {
  executionId: 'execution-1',
  id: 'human-task-1',
  policyRef: 'support.refund',
  version: 5
};

describe('workflow runtime action evidence', () => {
  it('creates stable, backend-compatible evidence for an event signal', async () => {
    const first = await createEventSignalEvidence(wait);
    const retry = await createEventSignalEvidence(wait);

    expect(retry).toEqual(first);
    expect(first.key).toMatch(/^manual-signal:[a-f0-9]{32}$/);
    expect(first.digest).toMatch(/^sha256:[a-f0-9]{64}$/);
  });

  it('binds a human-task digest to the exact decision', async () => {
    const approval = await createHumanTaskDecisionEvidence(humanTask, true);
    const rejection = await createHumanTaskDecisionEvidence(humanTask, false);

    expect(approval).not.toEqual(rejection);
    expect(approval.key).toMatch(/^human-decision:approve:[a-f0-9]{24}$/);
    expect(rejection.key).toMatch(/^human-decision:reject:[a-f0-9]{24}$/);
    expect(approval.digest).toMatch(/^sha256:[a-f0-9]{64}$/);
    expect(rejection.digest).toMatch(/^sha256:[a-f0-9]{64}$/);
  });
});
