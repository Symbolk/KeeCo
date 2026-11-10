import { Context } from '@keeco/cordis';
import {
  OpenSandboxExecutionTarget,
  LocalTrustedTarget,
  EchoModelAdapter
} from '@keeco/agent-runtime';
import { createSandboxPlugin } from '@keeco/execution-plane';
import { afterEach, expect, it, vi } from 'vitest';

afterEach(() => vi.restoreAllMocks());

it('exposes the normal execution target through ctx.sandbox and owns its lifecycle', async () => {
  const initialize = vi
    .spyOn(OpenSandboxExecutionTarget.prototype, 'initialize')
    .mockResolvedValue();
  const close = vi.spyOn(OpenSandboxExecutionTarget.prototype, 'close').mockResolvedValue();
  const ctx = new Context();
  const fiber = ctx.plugin(
    createSandboxPlugin({
      provider: 'opensandbox',
      options: {
        domain: 'sandbox.internal:8080',
        apiKey: 'test-key'.repeat(8),
        protocol: 'http',
        image: 'python:3.12-slim',
        timeoutSeconds: 900,
        commandTimeoutMs: 30000,
        readyTimeoutSeconds: 60,
        maxOutputBytes: 65536,
        maxSandboxes: 8,
        isRunActive: async () => false,
        modelTarget: new LocalTrustedTarget(new EchoModelAdapter(), [])
      }
    })
  );
  await fiber;
  const host = ctx.sandbox;
  expect(host.target).toBeInstanceOf(OpenSandboxExecutionTarget);
  await Promise.all([host.start(), host.start()]);
  expect(initialize).toHaveBeenCalledOnce();
  await host.close();
  await fiber.dispose();
  expect(close).toHaveBeenCalledOnce();
});
