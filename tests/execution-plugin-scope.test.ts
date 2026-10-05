import { Context } from '@keeco/cordis';
import { describe, expect, it } from 'vitest';
import {
  createPluginTarget,
  pluginCapabilityId,
  type ExecutionTarget,
  type InvocationContext
} from '@keeco/agent-runtime';
import type { ExecutionCommand, ExecutionReceipt } from '@keeco/contracts';
import type { ExecutionScopeEvent } from '@keeco/execution-plane';
import { createExecutionScopedTarget } from '../packages/execution-plane/src/execution-plugin-scope.js';

/**
 * Per-execution Cordis composition for plugin dispatches: sealed plugin
 * capabilities compose an isolated Fiber subtree under the application root
 * (scoped by binding digest) and dispose it with an owner-confirmed receipt;
 * model calls and binding-free calls pass through untouched.
 */

const command = (capabilityId: string, bindingDigest: string | null): ExecutionCommand => ({
  callId: 'call_testcall00000001',
  attemptId: 'att_testattempt00001',
  leaseGeneration: 1,
  capabilityId,
  capabilityVersion: '1.0.0',
  input: {
    ...(bindingDigest
      ? {
          invocation: {
            runId: 'run_testrun00000001',
            callId: 'call_testcall00000001',
            attemptId: 'att_testattempt00001',
            generation: 1,
            bindingDigest,
            principal: {
              tenantId: 'tenant-a',
              workspaceId: 'default',
              subjectId: 'owner-user',
              subjectKind: 'user',
              source: 'http-session'
            },
            modelIdentifier: null,
            modelCatalogId: null,
            modelSemanticDigest: null,
            agentReleaseId: null,
            tool: null
          } satisfies InvocationContext
        }
      : {})
  },
  idempotencyKey: `idem-${capabilityId}-${bindingDigest ?? 'free'}`,
  deadlineMs: 60_000,
  authorization: {
    tenantId: 'tenant-a',
    workspaceId: 'default',
    subject: 'owner-user',
    grants: ['plugin.invoke']
  },
  target: { id: 'tgt_testtarget000001', kind: 'local-trusted' }
});

const okReceipt = (input: ExecutionCommand): ExecutionReceipt => ({
  attemptId: input.attemptId,
  leaseGeneration: input.leaseGeneration,
  outcome: 'succeeded',
  output: { done: true }
});

const capturingTarget = (): ExecutionTarget & { seen: ExecutionCommand[] } => {
  const seen: ExecutionCommand[] = [];
  return {
    seen,
    id: 'plugin-platform',
    kind: 'local-trusted',
    trusted: true,
    canExecute: () => true,
    describeCapability: () => null,
    async execute(input: ExecutionCommand): Promise<ExecutionReceipt> {
      seen.push(input);
      return okReceipt(input);
    }
  };
};

describe('execution plugin Cordis scope', () => {
  it('composes and releases an isolated scope per sealed plugin dispatch', async () => {
    const root = new Context();
    const inner = capturingTarget();
    const events: ExecutionScopeEvent[] = [];
    const scoped = createExecutionScopedTarget({
      root,
      inner,
      onScopeEvent: (event) => events.push(event)
    });
    expect(scoped.id).toBe(inner.id);
    expect(scoped.canExecute(pluginCapabilityId('pkg-a'))).toBe(true);

    const digestA = 'sha256:' + 'a'.repeat(64);
    const receipt = await scoped.execute(command(pluginCapabilityId('pkg-a'), digestA));
    expect(receipt.outcome).toBe('succeeded');
    expect(events.map((event) => event.kind)).toEqual(['composed', 'released']);
    expect(events[0]?.scope).toMatch(/^execution\.a{24}$/);

    // A different sealed binding composes a differently-named scope.
    const digestB = 'sha256:' + 'b'.repeat(64);
    await scoped.execute(command(pluginCapabilityId('pkg-a'), digestB));
    const scopes = events.filter((event) => event.kind === 'composed').map((event) => event.scope);
    expect(scopes[0]).not.toBe(scopes[1]);
  });

  it('passes model and binding-free calls through without composing a scope', async () => {
    const root = new Context();
    const inner = capturingTarget();
    const events: ExecutionScopeEvent[] = [];
    const scoped = createExecutionScopedTarget({
      root,
      inner,
      onScopeEvent: (e) => events.push(e)
    });

    await scoped.execute(command('model.generate', 'sha256:' + 'c'.repeat(64)));
    await scoped.execute(command(pluginCapabilityId('pkg-a'), null));
    expect(events).toEqual([]);
    expect(inner.seen).toHaveLength(2);
  });

  it('delegates real plugin execution to the inner target unchanged', async () => {
    const root = new Context();
    const target = createPluginTarget([
      {
        pluginKey: 'pkg-a',
        version: '1.0.0',
        operations: [
          {
            name: 'probe',
            sideEffect: 'none',
            handler: async () => ({ ok: true })
          }
        ]
      }
    ]);
    const events: ExecutionScopeEvent[] = [];
    const scoped = createExecutionScopedTarget({
      root,
      inner: target,
      onScopeEvent: (e) => events.push(e)
    });
    const digest = 'sha256:' + 'd'.repeat(64);
    const base = command(pluginCapabilityId('pkg-a'), digest);
    const invocation = base.input['invocation'] as InvocationContext;
    const receipt = await scoped.execute({
      ...base,
      input: {
        ...base.input,
        operation: 'probe',
        invocation: {
          ...invocation,
          tool: {
            capability: pluginCapabilityId('pkg-a'),
            capabilityVersion: '1.0.0',
            plugin: {
              installationId: 'ins_testinstall001',
              installationControlVersion: 1,
              packageKey: 'pkg-a',
              packageVersion: '1.0.0',
              packageDigest: 'sha256:' + 'e'.repeat(64)
            },
            operations: ['probe']
          }
        }
      }
    });
    expect(receipt.outcome).toBe('succeeded');
    expect(events.map((event) => event.kind)).toEqual(['composed', 'released']);
  });
});
