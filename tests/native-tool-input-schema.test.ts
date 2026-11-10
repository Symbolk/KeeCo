import { expect, it } from 'vitest';
import { z } from 'zod';
import { Context } from '@keeco/cordis';
import { SystemPrompt } from '@keeco/harness/runtime/context';
import { ToolRuntime } from '@keeco/harness/runtime/tools';

// No model is mounted or called: exercise the real pre-approval tool pipeline.
it('validates full native JSON Schema constraints before authorization and preserves coercion', async () => {
  const ctx = new Context();
  let approvals = 0;
  const executed: unknown[] = [];
  try {
    await ctx.plugin(SystemPrompt);
    await ctx.plugin(ToolRuntime);
    ctx.provide('approval', {
      check: async () => {
        approvals++;
        return { kind: 'allow' as const };
      },
      request: async () => {
        throw new Error('No approval interaction expected');
      }
    });
    const schema = z.toJSONSchema(
      z.strictObject({
        query: z.string().min(2).max(5),
        limit: z.number().int().min(1).max(4),
        names: z.array(z.string().min(1)).min(1).max(2),
        selector: z.union([z.literal('all'), z.strictObject({ id: z.string().uuid() })])
      })
    );
    ctx.tools.register({
      name: 'catalog.read',
      description: 'Read selected records',
      parameters: { ...schema },
      output: { schema: { type: 'object' }, render: () => [] },
      execute: async (args) => {
        executed.push(args);
        return {};
      }
    });
    const base = { query: 'hello', limit: '2', names: ['record'], selector: 'all' };
    let call = 0;
    const invoke = (args: unknown) =>
      ctx.tools.execute({
        callId: `input-schema-${++call}` as never,
        name: 'catalog.read',
        arguments: args,
        signal: new AbortController().signal
      });
    for (const change of [
      { query: '' },
      { query: 'too long' },
      { limit: 0 },
      { limit: 5 },
      { names: [] },
      { names: [''] },
      { names: ['a', 'b', 'c'] },
      { selector: 'other' },
      { selector: { id: 'invalid' } },
      { tenantId: 'forged' }
    ]) {
      const result = await invoke({ ...base, ...change });
      expect(result.isError, JSON.stringify(change)).toBe(true);
    }
    expect(approvals).toBe(0);
    expect(executed).toEqual([]);
    expect((await invoke(base)).isError).not.toBe(true);
    expect(approvals).toBeGreaterThan(0);
    expect(executed).toEqual([{ ...base, limit: 2 }]);
    // The caller can mutate its own schema after registration; this cannot
    // change the model contract or the conversion performed before approval.
    const limit = (schema.properties as Record<string, Record<string, unknown>>).limit!;
    limit.type = 'string';
    const exported = ctx.tools.schemas().find((item) => item.name === 'catalog.read')!;
    expect(
      (exported.parameters.properties as Record<string, Record<string, unknown>>).limit!.type
    ).toBe('integer');
    expect((await invoke(base)).isError).not.toBe(true);
    expect(executed.at(-1)).toEqual({ ...base, limit: 2 });
  } finally {
    await ctx.fiber.dispose();
  }
});
