import { describe, expect, it } from 'vitest';
import { assembleExecutionTargets } from '@keeco/execution-plane';
import type { ExecutionTarget } from '@keeco/agent-runtime';
import type { FairScheduler } from '@keeco/storage';

/**
 * Dispatch-slot release on the scheduling wrapper (2026-10-15 rerun-15-07
 * defect): an attempt aborted mid-execute rejects owner.execute, and before
 * the fix the skipped release() left its 'active' resource_dispatch_queue row
 * behind forever — one leaked actor slot per abandoned attempt until
 * actorLimit wedged the actor with resource_dispatch_capacity_exceeded.
 *
 * These tests pin the three release lanes:
 * - thrown transport → release (the attempt is already abandoned; retention
 *   prevents nothing because re-dispatch enqueues with fresh ids);
 * - settled non-unknown receipt → release (pre-existing behavior);
 * - 'external-unknown' receipt → capacity RETAINED (deliberate design: the
 *   external side may still be running — not a leak to fix here).
 */

interface SchedulerLog {
  readonly released: string[];
  readonly claimed: string[];
}

function recordingScheduler(log: SchedulerLog): FairScheduler {
  return {
    async enqueue() {
      return true;
    },
    async claim(id) {
      log.claimed.push(id);
      return true;
    },
    async release(id) {
      log.released.push(id);
    }
  };
}

function fakeTarget(
  execute: (capabilityId: string) => Promise<Record<string, unknown>>
): ExecutionTarget {
  return {
    id: 'fake-tools',
    kind: 'local-trusted',
    trusted: true,
    canExecute: (capabilityId: string) => capabilityId.startsWith('fake.'),
    describeCapability: () => null,
    execute: ((command: { capabilityId: string }) => execute(command.capabilityId)) as never
  } as never;
}

function command(capabilityId: string): Record<string, unknown> {
  return {
    capabilityId,
    attemptId: 'attempt-1',
    leaseGeneration: 1,
    input: { invocation: { principal: { subjectId: 'actor-a' } } },
    authorization: { subject: 'actor-a' }
  };
}

describe('scheduling wrapper releases dispatch slots honestly', () => {
  it('releases the slot when the wrapped execute throws', async () => {
    const log: SchedulerLog = { released: [], claimed: [] };
    const boom = new Error('attempt deadline aborted the transport');
    const targets = assembleExecutionTargets({
      modelClient: {} as never,
      nativeAgentTools: fakeTarget(async () => {
        throw boom;
      }),
      scheduler: recordingScheduler(log)
    });
    const scheduled = targets.find((target) => target.id === 'fake-tools')!;
    await expect(scheduled.execute(command('fake.tool') as never, undefined)).rejects.toBe(boom);
    expect(log.claimed.length).toBe(1);
    // The regression: before the fix this list stayed empty and the actor
    // slot leaked for the lifetime of the queue table.
    expect(log.released.length).toBe(1);
  });

  it('releases the slot after a settled receipt', async () => {
    const log: SchedulerLog = { released: [], claimed: [] };
    const targets = assembleExecutionTargets({
      modelClient: {} as never,
      nativeAgentTools: fakeTarget(async () => ({ outcome: 'succeeded' })),
      scheduler: recordingScheduler(log)
    });
    const scheduled = targets.find((target) => target.id === 'fake-tools')!;
    await scheduled.execute(command('fake.tool') as never, undefined);
    expect(log.released.length).toBe(1);
  });

  it('retains capacity for external-unknown receipts (by design)', async () => {
    const log: SchedulerLog = { released: [], claimed: [] };
    const targets = assembleExecutionTargets({
      modelClient: {} as never,
      nativeAgentTools: fakeTarget(async () => ({ outcome: 'external-unknown' })),
      scheduler: recordingScheduler(log)
    });
    const scheduled = targets.find((target) => target.id === 'fake-tools')!;
    await scheduled.execute(command('fake.tool') as never, undefined);
    expect(log.released.length).toBe(0);
  });

  it('never schedules model.generate or workflow.task', async () => {
    const log: SchedulerLog = { released: [], claimed: [] };
    const seen: string[] = [];
    const targets = assembleExecutionTargets({
      modelClient: {} as never,
      nativeAgentTools: fakeTarget(async (capabilityId) => {
        seen.push(capabilityId);
        return { outcome: 'succeeded' };
      }),
      scheduler: recordingScheduler(log)
    });
    const scheduled = targets.find((target) => target.id === 'fake-tools')!;
    await scheduled.execute(command('model.generate') as never, undefined);
    await scheduled.execute(command('workflow.task') as never, undefined);
    expect(seen).toEqual(['model.generate', 'workflow.task']);
    expect(log.claimed.length).toBe(0);
  });
});
