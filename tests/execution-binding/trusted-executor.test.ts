import { describe, expect, it } from 'vitest';
import { createPluginTarget } from '../../apps/api/src/plugin-execution.js';
import { harnessPluginExecutor, operationEnumOf, PLUGIN, wireProbeCommand } from './fixtures.js';

describe('plugin execution target: trusted first-party executor接点 (round-5 item 5)', () => {
  it('declares plugin.<key> from the executor with the operation enum merged into the schema', () => {
    const runs: { operation: string; input: Record<string, unknown> }[] = [];
    const target = createPluginTarget([harnessPluginExecutor(runs)]);
    expect(target.canExecute(`plugin.${PLUGIN.packageKey}`)).toBe(true);
    expect(target.canExecute('test.echo')).toBe(false);
    const capability = target.describeCapability(`plugin.${PLUGIN.packageKey}`);
    if (!capability) throw new Error('capability not declared');
    expect(capability.version).toBe('0.0.1');
    expect(operationEnumOf({ id: capability.id, inputSchema: capability.inputSchema })).toEqual([
      'search.query',
      'extra.op',
      'fs.write'
    ]);
  });

  it('refuses unknown operations and undeclared capabilities with zero handler runs', async () => {
    const runs: { operation: string; input: Record<string, unknown> }[] = [];
    const target = createPluginTarget([harnessPluginExecutor(runs)]);
    const command = wireProbeCommand({
      attemptId: 'att_plugin000001',
      capabilityId: `plugin.${PLUGIN.packageKey}`,
      input: { operation: 'not.an.operation' }
    });
    // Round-6 precedence: the trusted invocation context is verified BEFORE
    // the operation bound — a context-less call is invocation_missing, never
    // an operation verdict.
    const contextless = await target.execute(command);
    expect(contextless.outcome).toBe('failed');
    expect(contextless.error?.code).toBe('invocation_missing');
    // With a properly sealed invocation, the unknown operation refuses with
    // the round-5 verdict and still reaches no handler.
    const sealed: Record<string, unknown> = {
      attemptId: command.attemptId,
      generation: command.leaseGeneration,
      runId: 'run_plugin0000001',
      tool: {
        capability: `plugin.${PLUGIN.packageKey}`,
        capabilityVersion: '0.0.1',
        operations: ['search.query', 'extra.op', 'fs.write'],
        plugin: {
          installationId: 'inst_plugin00001',
          installationControlVersion: 1,
          packageKey: PLUGIN.packageKey,
          packageVersion: '1.0.0',
          packageDigest: `sha256:${'a'.repeat(64)}`
        }
      }
    };
    const refused = await target.execute({
      ...command,
      input: { operation: 'not.an.operation', invocation: sealed }
    });
    expect(refused.outcome).toBe('failed');
    expect(refused.error?.code).toBe('plugin_operation_revoked');
    const undeclared = await target.execute({
      ...command,
      capabilityId: 'plugin.other/two'
    });
    expect(undeclared.outcome).toBe('failed');
    expect(undeclared.error?.code).toBe('capability_not_executable');
    expect(runs).toEqual([]);
  });

  it('refuses a second registration of the same plugin key at either version', () => {
    const runs: { operation: string; input: Record<string, unknown> }[] = [];
    const target = createPluginTarget([harnessPluginExecutor(runs, '1.0.0')]);
    expect(() => target.register(harnessPluginExecutor(runs, '2.0.0'))).toThrow(
      /already registered/
    );
    expect(() => target.register(harnessPluginExecutor(runs, '1.0.0'))).toThrow(
      /already registered/
    );
  });
});
