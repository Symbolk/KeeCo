import { z } from 'zod';
import { expect, it, vi } from 'vitest';
import type { ExecutionCommand } from '@keeco/contracts';
import type { RunStore } from '@keeco/agent-runtime';
import { PortableSessionTools } from '../packages/execution-plane/src/portable-session-tools.js';

function fixture(
  authorize: () => Promise<void>,
  handler = vi.fn(async (_input: unknown) => ({ saved: true }))
) {
  const store = {
    getRun: async () => ({
      id: 'run',
      status: 'running',
      tenantId: 'tenant',
      workspaceId: 'workspace',
      leaseGeneration: 1,
      input: { principal: { subject: { kind: 'user', id: 'owner' } } },
      binding: {
        closureDigest: 'digest',
        tools: [{ capability: 'session.example', capabilityVersion: '1.0.0' }]
      }
    }),
    listCalls: async () => [
      { id: 'call', capabilityId: 'session.example', generation: 1, input: { value: 'committed' } }
    ]
  } as unknown as RunStore;
  const target = new PortableSessionTools(
    store,
    [
      {
        id: 'session.example',
        description: 'Session example',
        schema: z.object({ value: z.string() }),
        sideEffect: 'idempotent',
        run: handler
      }
    ],
    authorize
  );
  const command: ExecutionCommand = {
    callId: 'call',
    attemptId: 'attempt',
    leaseGeneration: 1,
    capabilityId: 'session.example',
    capabilityVersion: '1.0.0',
    input: {
      value: 'untrusted-command',
      invocation: {
        runId: 'run',
        callId: 'call',
        attemptId: 'attempt',
        generation: 1,
        bindingDigest: 'digest',
        principal: {
          tenantId: 'tenant',
          workspaceId: 'workspace',
          subjectKind: 'user',
          subjectId: 'owner'
        }
      }
    },
    idempotencyKey: 'attempt',
    deadlineMs: 1000,
    target: { id: target.id, kind: target.kind },
    authorization: {
      tenantId: 'tenant',
      workspaceId: 'workspace',
      subject: 'user:owner',
      grants: []
    }
  };
  return { target, command, handler };
}

it('does not enter a tool when cancellation arrives during asynchronous authorization', async () => {
  const controller = new AbortController();
  const { target, command, handler } = fixture(async () => {
    await Promise.resolve();
    controller.abort();
  });
  expect(await target.execute(command, { signal: controller.signal })).toMatchObject({
    outcome: 'canceled',
    effectReport: { completed: false }
  });
  expect(handler).not.toHaveBeenCalled();
});

it('retains uncertain external effects even if cancellation follows the dispatch', async () => {
  const controller = new AbortController();
  const handler = vi.fn(async () => {
    controller.abort();
    throw Object.assign(new Error('external outcome unknown'), { code: 'EXTERNAL_UNKNOWN' });
  });
  const { target, command } = fixture(async () => {}, handler);
  expect(await target.execute(command, { signal: controller.signal })).toMatchObject({
    outcome: 'external-unknown',
    error: { code: 'EXTERNAL_UNKNOWN' },
    effectReport: { sideEffect: 'external-unknown', completed: false }
  });
});

it('uses committed arguments and rechecks authorization after execution', async () => {
  const authorize = vi.fn(async () => {});
  const { target, command, handler } = fixture(authorize);
  expect(await target.execute(command)).toMatchObject({ outcome: 'succeeded' });
  expect(handler.mock.calls[0]?.[0]).toEqual({ value: 'committed' });
  expect(authorize).toHaveBeenCalledTimes(2);
});

it('refuses a stale call envelope before executing or authorizing a tool', async () => {
  const authorize = vi.fn(async () => {});
  const { target, command, handler } = fixture(authorize);
  expect(await target.execute({ ...command, callId: 'foreign-call' })).toMatchObject({
    outcome: 'failed'
  });
  expect(authorize).not.toHaveBeenCalled();
  expect(handler).not.toHaveBeenCalled();
});
