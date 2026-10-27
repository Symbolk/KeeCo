import { expect, it, vi } from 'vitest';
import type { ExecutionTarget, RunRecord } from '@keeco/agent-runtime';
import type { ToolDefinition } from '@keeco/harness/runtime/tools';
import { defineNativeTargetToolDefinitions } from '../packages/execution-plane/src/harness/native-tool-bridge.js';

it('keeps selected native capabilities on their native authority path and propagates revocation', async () => {
  const invokeTool = vi.fn().mockResolvedValue({ documentId: 'saved-by-owner' });
  const execute = vi.fn().mockRejectedValue(new Error('legacy_dispatch_must_not_run'));
  const target = {
    id: 'native',
    kind: 'local-trusted',
    execute,
    invokeTool,
    describeCapability: () => ({
      id: 'session.office',
      version: '1.0.0',
      sideEffect: 'idempotent',
      inputSchema: { type: 'object', properties: { operation: { type: 'string' } } }
    })
  } as unknown as ExecutionTarget;
  const run = {
    binding: { tools: [{ capability: 'session.office', capabilityVersion: '1.0.0' }] }
  } as unknown as RunRecord;
  const resolve = vi.fn().mockResolvedValue(run);
  const [definition] = defineNativeTargetToolDefinitions({
    target,
    capabilityId: 'session.office',
    runFor: resolve
  });
  const controller = new AbortController();
  const context = {
    callId: 'native-call',
    signal: controller.signal,
    agent: { id: 'native-session' }
  } as unknown as Parameters<NonNullable<ToolDefinition['execute']>>[1];
  const args = { operation: 'create' };
  await expect(definition!.execute!(args, context)).resolves.toEqual({
    documentId: 'saved-by-owner'
  });
  expect(resolve).toHaveBeenCalledWith(
    expect.objectContaining({ runtimeSessionId: 'native-session', callId: 'native-call' })
  );
  expect(invokeTool).toHaveBeenCalledWith('session.office', args, run, controller.signal, {
    callId: 'native-call'
  });
  expect(execute).not.toHaveBeenCalled();
  invokeTool.mockRejectedValueOnce(new Error('session_authorization_revoked'));
  await expect(definition!.execute!(args, context)).rejects.toThrow(
    'session_authorization_revoked'
  );
  expect(execute).not.toHaveBeenCalled();
  resolve.mockResolvedValueOnce({ ...run, binding: { ...run.binding, tools: [] } });
  await expect(definition!.execute!(args, context)).rejects.toThrow('native_target_not_bound');
  expect(invokeTool).toHaveBeenCalledTimes(2);
});
