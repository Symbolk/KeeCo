import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createHash, webcrypto } from 'node:crypto';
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

describe.each(['native', 'portable'])(
  'workflow runtime action evidence using %s SHA-256',
  (implementation) => {
    beforeEach(() => vi.stubGlobal('crypto', implementation === 'native' ? webcrypto : {}));
    afterEach(() => vi.unstubAllGlobals());
    it('creates stable, backend-compatible evidence for an event signal', async () => {
      const first = await createEventSignalEvidence(wait);
      const retry = await createEventSignalEvidence(wait);

      expect(retry).toEqual(first);
      expect(first.key).toMatch(/^manual-signal:[a-f0-9]{32}$/);
      expect(first.digest).toBe(
        `sha256:${createHash('sha256')
          .update(JSON.stringify({ signalKey: first.key }))
          .digest('hex')}`
      );
    });

    it('binds a human-task digest to the exact decision', async () => {
      const approval = await createHumanTaskDecisionEvidence(humanTask, true);
      const rejection = await createHumanTaskDecisionEvidence(humanTask, false);

      expect(approval).not.toEqual(rejection);
      expect(approval.key).toMatch(/^human-decision:approve:[a-f0-9]{24}$/);
      expect(rejection.key).toMatch(/^human-decision:reject:[a-f0-9]{24}$/);
      expect(approval.digest).toBe(
        `sha256:${createHash('sha256')
          .update(JSON.stringify({ approved: true }))
          .digest('hex')}`
      );
      expect(rejection.digest).toBe(
        `sha256:${createHash('sha256')
          .update(JSON.stringify({ approved: false }))
          .digest('hex')}`
      );
      const otherTask = await createHumanTaskDecisionEvidence(
        { ...humanTask, id: 'other-task' },
        true
      );
      expect(otherTask.key).not.toBe(approval.key);
      expect(otherTask.digest).toBe(approval.digest);
    });
  }
);
