import { describe, expect, it, vi } from 'vitest';
import { prepareToolInput } from '@keeco/agent-runtime';
import { createAgentAuthoringTools } from '@keeco/plugins/builtin/agents';
import { createWorkflowAuthoringTools } from '@keeco/plugins/builtin/workflows';
import { createInteractionPermissionBoundary } from '../apps/api/src/interaction-compose.js';

it('authoring create arguments survive the original runtime admission envelope', () => {
  const pool = {} as never;
  const permissions = {} as never;
  const definitions = [
    ...createAgentAuthoringTools({ pool, permissions }),
    ...createWorkflowAuthoringTools({ pool, permissions })
  ];
  for (const definition of definitions.filter((t) => t.id.endsWith('.create'))) {
    const args = { displayName: 'Draft' };
    expect(definition.schema.safeParse(args).success).toBe(true);
    const prepared = prepareToolInput(
      { toolCallId: 'call', name: definition.id, arguments: JSON.stringify(args) },
      1
    );
    expect(prepared.admission).toBeUndefined();
    expect(prepared.input.displayName).toBe('Draft');
  }
});

describe('interaction queue uses unified capability authorization', () => {
  it('rejects a revoked grant at queue boundaries and before publishing', async () => {
    let authorized = true;
    const check = vi.fn(async () => {
      if (!authorized) throw new Error('revoked');
      return {} as never;
    });
    const boundary = createInteractionPermissionBoundary({ assertCall: check });
    const source = {
      currentEpoch: vi.fn(async () => 'epoch'),
      resolve: vi.fn(async () => ({ authority: true }) as never)
    };
    const authority = boundary.authority(source);
    const invoke = boundary.invoker(async () => {
      expect(await authority.currentEpoch('run')).toBe('epoch');
      await authority.resolve({ runId: 'run' } as never);
      authorized = false;
      expect(await authority.currentEpoch('run')).toBe('capability-authorization-revoked');
      expect(await authority.resolve({ runId: 'run' } as never)).toMatchObject({
        refused: { kind: 'revoked' }
      });
      return { content: 'must not publish' };
    });
    await expect(
      invoke('browser.read', {}, { id: 'run' } as never, undefined, { callId: 'call' })
    ).rejects.toThrow('revoked');
    expect(source.resolve).toHaveBeenCalledTimes(1);
    expect(check).toHaveBeenCalledWith({ id: 'run' }, 'browser.read', {}, 'call');
    // An unrelated human control request keeps its original authority source.
    expect(await authority.currentEpoch('human-control')).toBe('epoch');
  });
  it('does not confuse concurrent run authorization or allow changing the run at a boundary', async () => {
    const boundary = createInteractionPermissionBoundary({
      assertCall: async (run) => {
        if (run.id === 'denied') throw new Error('denied');
        return {} as never;
      }
    });
    const source = { currentEpoch: async () => 'epoch', resolve: vi.fn(async () => ({}) as never) };
    const authority = boundary.authority(source);
    const invoke = boundary.invoker(async (_id, _args, run) => {
      await Promise.resolve();
      expect(await authority.currentEpoch(run.id)).toBe('epoch');
      expect(await authority.resolve({ runId: 'another-run' } as never)).toMatchObject({
        refused: { kind: 'revoked' }
      });
      return {};
    });
    const results = await Promise.allSettled(
      ['allowed', 'denied'].map((id) => invoke('browser.read', {}, { id } as never))
    );
    expect(results.map((r) => r.status)).toEqual(['fulfilled', 'rejected']);
    expect(source.resolve).not.toHaveBeenCalled();
  });
});
