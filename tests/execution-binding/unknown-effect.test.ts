import { executionReceiptSchema } from '@keeco/contracts';
import { describe, expect, it } from 'vitest';
import {
  createPluginTarget,
  externalEffectUnknown,
  type PluginOperationExecutor
} from '../../apps/api/src/plugin-execution.js';
import {
  driveAgentRun,
  PLUGIN,
  pluginAuthorityFixture,
  pluginToolCall,
  PRINCIPAL,
  wireProbeCommand
} from './fixtures.js';

// ---------------------------------------------------------------------------
// Round-8 (R): the neutral unknown-effect result branch on the plugin target
// ---------------------------------------------------------------------------

describe('plugin execution target: neutral unknown-effect declaration (round-8 R)', () => {
  /**
   * MCP-shaped first-party executor: the operation dispatches an external
   * effect, then reads the persistent outcome record. When that record says
   * the terminal state is unobservable, the handler DECLARES unknown through
   * the neutral branch — it never returns the record as ordinary JSON output.
   */
  function outcomeRecordExecutor(
    recordState: 'unknown' | 'succeeded' | 'unknown-plain',
    handlerRuns: unknown[] = []
  ): PluginOperationExecutor {
    return {
      pluginKey: PLUGIN.packageKey,
      version: '0.0.1',
      description: 'Round-8 outcome-record executor',
      inputSchema: { type: 'object', properties: { query: { type: 'string' } } },
      operations: [
        {
          name: 'fs.write',
          sideEffect: 'external-unknown',
          async handler() {
            handlerRuns.push({ operation: 'fs.write' });
            if (recordState === 'unknown')
              return externalEffectUnknown(
                'Send dispatched; no terminal evidence for the external effect',
                { outcomeRecord: { state: 'unknown', recordedAt: '2026-09-19T00:00:02Z' } }
              );
            return { outcomeRecord: { state: recordState } };
          }
        }
      ]
    };
  }

  /** A complete core-sealed invocation for direct-execute tests (fs.write). */
  const fsWriteInvocation = (attemptId: string): Record<string, unknown> => ({
    attemptId,
    generation: 1,
    runId: 'run_r8sealed0001',
    callId: 'call_r8sealed0001',
    bindingDigest: 'sha256:r8',
    principal: {
      tenantId: PRINCIPAL.tenantId,
      workspaceId: PRINCIPAL.workspaceId,
      subjectId: PRINCIPAL.subject.id,
      subjectKind: 'user',
      source: 'http-session'
    },
    tool: {
      capability: `plugin.${PLUGIN.packageKey}`,
      capabilityVersion: '0.0.1',
      operations: ['fs.write'],
      plugin: {
        installationId: PLUGIN.installationId,
        installationControlVersion: 2,
        packageKey: PLUGIN.packageKey,
        packageVersion: PLUGIN.version,
        packageDigest: PLUGIN.packageDigest
      }
    }
  });

  it('maps an explicit declaration to an external-unknown receipt — the unknown state is never JSON-buried success', async () => {
    const handlerRuns: unknown[] = [];
    const target = createPluginTarget([outcomeRecordExecutor('unknown', handlerRuns)]);
    const receipt = await target.execute(
      wireProbeCommand({
        attemptId: 'att_r8unknown0001',
        capabilityId: `plugin.${PLUGIN.packageKey}`,
        input: {
          operation: 'fs.write',
          query: 'wire',
          invocation: fsWriteInvocation('att_r8unknown0001')
        }
      })
    );
    expect(handlerRuns).toHaveLength(1);
    expect(receipt.outcome).toBe('external-unknown');
    expect(receipt.error?.code).toBe('external_unknown');
    expect(receipt.error?.message).toContain('no terminal evidence');
    // The observed evidence rides along for audit — but the receipt OUTCOME,
    // not this output, settles the call (unknown), and the run's transcript
    // never folds it back to the model.
    expect(receipt.output).toMatchObject({ outcomeRecord: { state: 'unknown' } });
    // No completion claim: `completed: false` would fabricate "nothing
    // happened" and `true` would fabricate success — absent is the honest form.
    expect(receipt.effectReport).toBeUndefined();
    // The receipt is wire-valid: audit/MCP consumers parse it off the same
    // strict contract every other executor receipt uses.
    expect(() => executionReceiptSchema.parse(receipt)).not.toThrow();
  });

  it("does not sniff success payloads — a plain record stays the handler's success claim, so unknown must be DECLARED", async () => {
    const handlerRuns: unknown[] = [];
    const target = createPluginTarget([outcomeRecordExecutor('unknown-plain', handlerRuns)]);
    // The handler returns the unobservable record as ORDINARY JSON (no
    // declaration): the runtime must not guess from payload contents — that
    // heuristic would break every legitimate record-shaped output. This lock
    // is what forces an MCP adapter to map record.state === 'unknown' through
    // externalEffectUnknown() instead of returning it.
    const receipt = await target.execute(
      wireProbeCommand({
        attemptId: 'att_r8plain000001',
        capabilityId: `plugin.${PLUGIN.packageKey}`,
        input: {
          operation: 'fs.write',
          query: 'wire',
          invocation: fsWriteInvocation('att_r8plain000001')
        }
      })
    );
    expect(handlerRuns).toHaveLength(1);
    expect(receipt.outcome).toBe('succeeded');
    expect(receipt.output).toMatchObject({ outcomeRecord: { state: 'unknown-plain' } });
  });

  it('settles external-unknown end-to-end through the real dispatch loop: call UNKNOWN, run unknown_side_effect, model never re-consulted', async () => {
    const handlerRuns: unknown[] = [];
    const fixture = pluginAuthorityFixture({
      specOperations: ['fs.write'],
      grantOperations: ['fs.write'],
      responses: [
        pluginToolCall('fs.write'),
        { content: 'never consulted: the run failed before any retry offer', toolCalls: [] }
      ],
      executor: outcomeRecordExecutor('unknown', handlerRuns)
    });
    const result = await driveAgentRun(fixture, 'r8-unknown-0001', {
      idempotencyKey: 'r8-unknown-0001',
      prompt: 'hello',
      approvalMode: 'full_access'
    });
    expect(result.run.status).toBe('failed');
    expect(result.run.failure?.code).toBe('unknown_side_effect');
    // The executor's declaration ran exactly once and settled exactly once.
    expect(handlerRuns).toHaveLength(1);
    const calls = await fixture.store.listCalls(result.runId);
    const toolCall = calls.find((call) => call.kind === 'tool');
    expect(toolCall?.status).toBe('unknown'); // never a fabricated 'failed'
    expect(toolCall?.error?.code).toBe('external_unknown');
    expect(toolCall?.error?.message).toContain('no terminal evidence');
    // The round never folded: no second model call was created, so the model
    // was never offered a "tool failed, please retry" prompt.
    expect(fixture.model?.requests).toHaveLength(1);
  });
});
