import { describe, expect, it, vi } from 'vitest';
import type { Sandbox, SandboxCreateOptions } from '@alibaba-group/opensandbox';
import type { ExecutionCommand } from '@keeco/contracts';
import {
  OpenSandboxExecutionTarget,
  type OpenSandboxOptions
} from '../packages/agent-runtime/src/execution/opensandbox.js';
import { graphRuntimeRequirements } from '@keeco/execution-plane';

function command(runId = 'run-1', capabilityId = 'sandbox.exec'): ExecutionCommand {
  return {
    callId: 'call',
    attemptId: 'attempt',
    leaseGeneration: 1,
    capabilityId,
    capabilityVersion: '1.0.0',
    input: {
      command: 'echo hello',
      invocation: {
        runId,
        callId: 'call',
        attemptId: 'attempt',
        generation: 1,
        principal: { tenantId: 'tenant', workspaceId: 'space', subjectId: 'user' }
      }
    },
    idempotencyKey: 'request',
    deadlineMs: 30_000,
    authorization: {
      tenantId: 'tenant',
      workspaceId: 'space',
      subject: `run:${runId}`,
      grants: [capabilityId]
    },
    target: { id: 'opensandbox', kind: 'sandbox' }
  };
}

function fixture(override: Partial<OpenSandboxOptions> = {}, stdoutText = 'hello') {
  const sandboxes: ReturnType<typeof mock>[] = [];
  function mock() {
    return {
      getEgressPolicy: vi.fn(async () => ({ defaultAction: 'deny', egress: [] })),
      commands: {
        runStream: vi.fn(async function* (
          _cmd: string,
          _opts?: unknown,
          _signal?: AbortSignal
        ): AsyncGenerator<
          { type: string; text?: string; error?: { value: string } },
          void,
          unknown
        > {
          yield { type: 'stdout', text: stdoutText };
          yield { type: 'execution_complete' };
          throw new Error('consumer must stop at completion instead of waiting for EOF');
        })
      },
      kill: vi.fn(async () => {}),
      close: vi.fn(async () => {}),
      filesWithIdentity: vi.fn(() => ({
        readBytes: vi.fn(async () => Buffer.from('content')),
        writeFiles: vi.fn(async () => {})
      }))
    };
  }
  const create = vi.fn(async (_options: SandboxCreateOptions) => {
    const sb = mock();
    sandboxes.push(sb);
    return sb as unknown as Sandbox;
  });
  const executeModel = vi.fn(async (cmd: ExecutionCommand) => ({
    attemptId: cmd.attemptId,
    leaseGeneration: cmd.leaseGeneration,
    outcome: 'succeeded' as const,
    output: { text: 'reply' }
  }));
  const options: OpenSandboxOptions = {
    domain: 'sandbox.internal:8080',
    apiKey: 'secret'.repeat(8),
    protocol: 'http',
    image: 'python:3.12-slim',
    timeoutSeconds: 900,
    commandTimeoutMs: 30000,
    readyTimeoutSeconds: 60,
    maxOutputBytes: 1024,
    maxSandboxes: 8,
    isRunActive: async () => true,
    modelTarget: {
      id: 'model',
      kind: 'local-trusted',
      trusted: true,
      canExecute: () => true,
      describeCapability: () => null,
      execute: executeModel
    },
    ...override
  };
  return {
    target: new OpenSandboxExecutionTarget(options, create),
    create,
    sandboxes,
    executeModel
  };
}

describe('OpenSandbox execution target', () => {
  it('refuses admission and destroys the sandbox when kernel resource verification fails', async () => {
    const f = fixture();
    const create = f.create.getMockImplementation()!;
    f.create.mockImplementationOnce(async (options) => {
      const sandbox = await create(options);
      f.sandboxes[0]!.commands.runStream.mockImplementationOnce(async function* () {
        yield { type: 'error', error: { value: '1' } };
        yield { type: 'execution_complete' };
      });
      return sandbox;
    });
    await expect(f.target.initialize()).rejects.toThrow('sandbox_setup_failed');
    expect(f.target.osIsolationActive).toBe(false);
    expect(f.sandboxes[0]!.kill).toHaveBeenCalledOnce();
    await f.target.close();
  });
  it('verifies a real environment before admission, pins denied egress and cleans the probe', async () => {
    const f = fixture();
    expect(f.target.osIsolationActive).toBe(false);
    await f.target.initialize();
    expect(f.target.osIsolationActive).toBe(true);
    expect(f.create.mock.calls[0]?.[0]).toMatchObject({
      networkPolicy: { defaultAction: 'deny', egress: [] }
    });
    expect(f.sandboxes[0]!.kill).toHaveBeenCalledOnce();
    await f.target.close();
  });
  it('reuses the run workspace, separates runs, executes as uid 1000 and destroys on shutdown', async () => {
    const f = fixture();
    await f.target.initialize();
    expect((await f.target.execute(command())).output).toMatchObject({
      stdout: 'hello',
      exitCode: 0
    });
    await f.target.execute(command());
    await f.target.execute(command('run-2'));
    expect(f.create).toHaveBeenCalledTimes(3);
    expect(f.sandboxes[1]!.commands.runStream.mock.calls[1]?.[1]).toMatchObject({
      uid: 1000,
      gid: 1000,
      workingDirectory: '/workspace'
    });
    await f.target.close();
    for (const sb of f.sandboxes) expect(sb.kill).toHaveBeenCalled();
  });
  it('refuses mismatched invocation and capability versions before creating a workspace', async () => {
    const f = fixture();
    await f.target.initialize();
    const cmd = command();
    cmd.attemptId = 'forged';
    expect((await f.target.execute(cmd)).error?.code).toBe('sandbox_invocation_mismatch');
    expect((await f.target.execute({ ...command(), capabilityVersion: '2.0.0' })).error?.code).toBe(
      'sandbox_capability_version_mismatch'
    );
    expect(f.create).toHaveBeenCalledOnce();
    await f.target.close();
  });
  it('does not reuse another principal’s workspace', async () => {
    const f = fixture();
    await f.target.initialize();
    await f.target.execute(command());
    const cmd = command();
    (cmd.input.invocation as { principal: { subjectId: string } }).principal.subjectId = 'other';
    expect((await f.target.execute(cmd)).error?.code).toBe('sandbox_owner_mismatch');
    await f.target.close();
  });
  it('checks sandbox availability even for plain model calls without exposing credentials to the environment', async () => {
    const f = fixture();
    await f.target.initialize();
    expect((await f.target.execute(command('run-1', 'model.generate'))).outcome).toBe('succeeded');
    expect(f.executeModel).toHaveBeenCalledOnce();
    expect(f.create.mock.calls[1]?.[0]).not.toHaveProperty('env');
    await f.target.close();
  });
  it.each([
    { text: 'hello', maxOutputBytes: 3, stdout: 'hel', truncated: true },
    { text: '😀', maxOutputBytes: 3, stdout: '', truncated: true },
    { text: '😀', maxOutputBytes: 4, stdout: '😀', truncated: false }
  ])(
    'bounds command output at a UTF-8 character boundary ($text / $maxOutputBytes bytes)',
    async ({ text, maxOutputBytes, stdout, truncated }) => {
      const f = fixture({ maxOutputBytes }, text);
      await f.target.initialize();
      const result = await f.target.execute(command());
      expect(result.output).toMatchObject({ stdout, truncated });
      expect(f.sandboxes[1]!.commands.runStream.mock.calls[1]?.[2]).toBeInstanceOf(AbortSignal);
      await f.target.close();
    }
  );
  it('fails closed and redacts upstream credential-bearing errors', async () => {
    const f = fixture();
    await f.target.initialize();
    f.create.mockRejectedValueOnce(new Error('OPEN-SANDBOX-API-KEY=secret'));
    const result = await f.target.execute(command());
    expect(result.outcome).toBe('failed');
    expect(JSON.stringify(result)).not.toContain('secret');
    expect(f.executeModel).not.toHaveBeenCalled();
    await f.target.close();
  });
  it('aborted requests do not allocate environments', async () => {
    const f = fixture();
    await f.target.initialize();
    const controller = new AbortController();
    controller.abort();
    expect((await f.target.execute(command(), { signal: controller.signal })).error?.code).toBe(
      'canceled'
    );
    expect(f.create).toHaveBeenCalledOnce();
    await f.target.close();
  });
  it('limits concurrent live environments', async () => {
    const f = fixture({ maxSandboxes: 1 });
    await f.target.initialize();
    await f.target.execute(command());
    expect((await f.target.execute(command('run-2'))).error?.code).toBe(
      'sandbox_capacity_exceeded'
    );
    await f.target.close();
  });
  it('reserves one environment before concurrent ledger checks resolve', async () => {
    let allow!: () => void;
    const pending = new Promise<void>((resolve) => {
      allow = resolve;
    });
    const f = fixture({
      maxSandboxes: 1,
      canCreateWorkspace: async () => {
        await pending;
        return true;
      }
    });
    await f.target.initialize();
    const first = f.target.execute(command());
    const same = f.target.execute(command());
    expect((await f.target.execute(command('other'))).error?.code).toBe(
      'sandbox_capacity_exceeded'
    );
    allow();
    expect((await first).outcome).toBe('succeeded');
    expect((await same).outcome).toBe('succeeded');
    expect(f.create).toHaveBeenCalledTimes(2);
    await f.target.close();
  });
  it('refuses to silently replace workspace state lost after a restart', async () => {
    const f = fixture({ canCreateWorkspace: async () => false });
    await f.target.initialize();
    expect((await f.target.execute(command())).error?.code).toBe('sandbox_workspace_lost');
    expect(f.create).toHaveBeenCalledOnce();
    await f.target.close();
  });
  it('cancellation kills an executing environment and forbids its reuse', async () => {
    const f = fixture();
    await f.target.initialize();
    await f.target.execute(command());
    const controller = new AbortController();
    f.sandboxes[1]!.commands.runStream.mockImplementationOnce(async function* () {
      controller.abort();
      yield { type: 'execution_complete' };
    });
    expect((await f.target.execute(command(), { signal: controller.signal })).error?.code).toBe(
      'canceled'
    );
    expect(f.sandboxes[1]!.kill).toHaveBeenCalledOnce();
    expect((await f.target.execute(command())).error?.code).toBe('sandbox_expired');
    await f.target.close();
  });
  it('refuses a backend whose network policy permits egress', async () => {
    const f = fixture();
    await f.target.initialize();
    const original = f.create.getMockImplementation()!;
    f.create.mockImplementationOnce(async (options) => {
      const sandbox = await original(options);
      f.sandboxes
        .at(-1)!
        .getEgressPolicy.mockResolvedValueOnce({ defaultAction: 'allow', egress: [] });
      return sandbox;
    });
    expect((await f.target.execute(command())).error?.code).toBe('sandbox_network_policy_mismatch');
    expect(f.sandboxes[1]!.kill).toHaveBeenCalledOnce();
    await f.target.close();
  });
  it('permits only the composed provider and still refuses unsupported network policies', () => {
    const lane = () => ({ id: 'opensandbox', osIsolation: true });
    expect(
      graphRuntimeRequirements({ sandbox: true, sandboxProvider: 'opensandbox' }, lane)
    ).toMatchObject({ sandboxProvider: 'opensandbox', networkPolicy: 'denied' });
    expect(() =>
      graphRuntimeRequirements({ sandbox: true, sandboxProvider: 'docker' }, lane)
    ).toThrow();
    expect(() =>
      graphRuntimeRequirements({ sandbox: true, networkPolicy: 'declared' }, lane)
    ).toThrow();
  });
});
