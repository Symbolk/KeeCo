import { approveFixtureTools } from './helpers/fixture-tool-approval.js';
/**
 * US05-5 (docs/plans/2026-09-29-unified-session-runtime-implementation.md §US05;
 * docs/runtime/HARNESS-EXECUTION-CONTRACTS.md): the capability-freeze contract — a
 * call's tool definition, parameter schema, output handling, and execution
 * body are ONE consistent snapshot for the whole call. A same-name
 * re-registration during the call — including inside a policy wait inside the
 * call — must never swap the implementation, whether the call entered through
 * a lease pin (CapabilityView.pin → executePinned) or by name (the agent
 * loop's path: the entry resolution is frozen for the in-flight call, and a
 * fresh call after the swap resolves the new definition). The
 * pre/guard/around/post governance pipeline still applies to frozen calls.
 *
 * Registry-level semantics (no database): the PG twin for US05's
 * owner/readiness/publication facts is tests/unified-session-capabilities.pg.test.ts.
 *
 * WRITTEN, NOT RUN — the unified verification phase (US14) executes these.
 */
import { describe, expect, it } from 'vitest';
import { CapabilityView } from '@keeco/harness';
import type { ToolDefinition } from '@keeco/harness/runtime/tools';
import { preparedGeneration } from './fixtures/dsh-run-path/helpers.js';

const executionSignal = () => new AbortController().signal;

/** A versioned probe tool: body marker and render are version-consistent. */
function versionedTool(
  name: string,
  version: string,
  parameters: Record<string, unknown>
): ToolDefinition {
  return {
    name,
    description: `probe ${version}`,
    parameters,
    output: {
      schema: { type: 'object', additionalProperties: true },
      render: () => [{ type: 'text', text: `${version}-render` }]
    },
    execute: async () => ({ marker: version })
  } as ToolDefinition;
}

const CLOSED_PARAMETERS = { type: 'object', properties: {}, additionalProperties: false };

describe('US05 CapabilityView.pin — frozen definition across the whole call', () => {
  it('a hot re-registration during the lease cannot hijack a pinned call', async () => {
    const { host, generation, tools } = await preparedGeneration('pub-us05-pin');
    approveFixtureTools(generation.internalContext(), 'cap_probe');
    try {
      const v1 = versionedTool('cap_probe', 'v1', CLOSED_PARAMETERS);
      const disposeV1 = tools.register(v1);
      const view = new CapabilityView(generation);
      const pinned = view.pin('cap_probe');
      expect(pinned.definition).toBe(v1);
      // The lease's hot update: dispose v1, register a same-named v2 with a
      // different body, schema, and renderer.
      disposeV1();
      const disposeV2 = tools.register(versionedTool('cap_probe', 'v2', CLOSED_PARAMETERS));
      // The pinned call executes v1 end to end — body value and renderer.
      const pinnedResult = await pinned.execute({
        callId: 'c-pin-hot' as never,
        name: 'cap_probe',
        arguments: {},
        signal: executionSignal()
      });
      expect(pinnedResult.isError).toBe(false);
      if (!pinnedResult.isError) {
        expect(pinnedResult.value).toEqual({ marker: 'v1' });
        expect(pinnedResult.content[0]).toMatchObject({ type: 'text', text: 'v1-render' });
      }
      // Control: a by-name call resolves the NEW definition — the registry
      // really swapped; only the pin froze.
      const liveResult = await tools.execute({
        callId: 'c-live-hot' as never,
        name: 'cap_probe',
        arguments: {},
        signal: executionSignal()
      });
      expect(liveResult.isError).toBe(false);
      if (!liveResult.isError) expect(liveResult.value).toEqual({ marker: 'v2' });
      // The view re-reads the live registry: a NEW pin sees v2 with its own
      // descriptor (schema digest changed with the parameters).
      const v2Parameters = {
        type: 'object',
        properties: { mode: { type: 'string' } },
        additionalProperties: false
      };
      disposeV2();
      tools.register(versionedTool('cap_probe', 'v3', v2Parameters));
      const repinned = view.pin('cap_probe');
      expect(repinned.descriptor.schemaDigest).not.toBe(pinned.descriptor.schemaDigest);
      expect(repinned.descriptor.description).toBe('probe v3');
    } finally {
      await host.close();
    }
  });

  it('a swap landing inside a policy wait cannot swap any in-flight call (pinned or by-name)', async () => {
    const { host, generation, tools } = await preparedGeneration('pub-us05-wait');
    approveFixtureTools(generation.internalContext(), 'cap_wait');
    try {
      const ctx = generation.internalContext();
      let current: ToolDefinition = versionedTool('cap_wait', 'v1', CLOSED_PARAMETERS);
      let disposeCurrent = tools.register(current);
      let version = 1;
      const disposePre = ctx.on('tools/pre-execute', async (_exec, next) => {
        // The wait window: policy is pending while a same-name update lands.
        await new Promise((resolve) => setTimeout(resolve, 5));
        disposeCurrent();
        version += 1;
        current = versionedTool('cap_wait', `v${version}`, CLOSED_PARAMETERS);
        disposeCurrent = tools.register(current);
        return next();
      });
      const view = new CapabilityView(generation);
      const pinned = view.pin('cap_wait');
      // Pinned before the wait: the mid-wait swap (v1→v2) does not reach it.
      const pinnedResult = await pinned.execute({
        callId: 'c-pin-wait' as never,
        name: 'cap_wait',
        arguments: {},
        signal: executionSignal()
      });
      expect(pinnedResult.isError).toBe(false);
      if (!pinnedResult.isError) expect(pinnedResult.value).toEqual({ marker: 'v1' });
      // By-name control entering through the same wait window: the call
      // freezes the definition live visibility resolved at ENTRY (v2, after
      // the first call's swap); its own mid-wait swap (v2→v3) must not reach
      // the in-flight call either — entry-freeze is not pin-only.
      const liveResult = await tools.execute({
        callId: 'c-live-wait' as never,
        name: 'cap_wait',
        arguments: {},
        signal: executionSignal()
      });
      expect(liveResult.isError).toBe(false);
      if (!liveResult.isError) expect(liveResult.value).toEqual({ marker: 'v2' });
      disposePre();
      // A FRESH call after the swap resolves the live registry: v3. The
      // registry really moved; only in-flight calls were frozen.
      const freshResult = await tools.execute({
        callId: 'c-live-fresh' as never,
        name: 'cap_wait',
        arguments: {},
        signal: executionSignal()
      });
      expect(freshResult.isError).toBe(false);
      if (!freshResult.isError) expect(freshResult.value).toEqual({ marker: 'v3' });
      disposeCurrent();
    } finally {
      await host.close();
    }
  });

  it('governance still applies to pinned calls: a guard denial is final', async () => {
    const { host, generation, tools } = await preparedGeneration('pub-us05-guard');
    approveFixtureTools(generation.internalContext(), 'cap_guarded');
    try {
      let bodyRuns = 0;
      const v1 = {
        name: 'cap_guarded',
        description: 'probe guarded',
        parameters: CLOSED_PARAMETERS,
        output: {
          schema: { type: 'object', additionalProperties: true },
          render: () => [{ type: 'text', text: 'guarded-render' }]
        },
        execute: async () => {
          bodyRuns += 1;
          return { marker: 'guarded' };
        }
      } as ToolDefinition;
      tools.register(v1);
      const unguard = tools.guard(() => 'denied: pinned tools are still governed');
      const view = new CapabilityView(generation);
      const pinned = view.pin('cap_guarded');
      const result = await pinned.execute({
        callId: 'c-pin-guard' as never,
        name: 'cap_guarded',
        arguments: {},
        signal: executionSignal()
      });
      expect(result.isError).toBe(true);
      if (result.isError)
        expect(result.error.message).toBe('denied: pinned tools are still governed');
      expect(bodyRuns).toBe(0);
      unguard();
    } finally {
      await host.close();
    }
  });

  it('a pin whose name does not match the call refuses as UNKNOWN_TOOL', async () => {
    const { host, tools } = await preparedGeneration('pub-us05-mismatch');
    try {
      const v1 = versionedTool('cap_a', 'v1', CLOSED_PARAMETERS);
      tools.register(v1);
      await expect(
        tools.executePinned(v1, {
          callId: 'c-pin-mismatch' as never,
          name: 'cap_b',
          arguments: {},
          signal: executionSignal()
        })
      ).rejects.toMatchObject({ code: 'UNKNOWN_TOOL' });
    } finally {
      await host.close();
    }
  });
});
