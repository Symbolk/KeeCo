import { describe, it, expect, vi } from 'vitest';
import { Context } from '@keeco/cordis';
import { CoreMemory } from '@keeco/memory';
import { createMemoryPlugin } from '@keeco/plugins/builtin/memory';
import type { Pool } from 'pg';

function fixture(read: () => Promise<{ rows: unknown[] }>) {
  const db = {
    query: vi.fn(async (sql: string) =>
      sql.startsWith('SELECT * FROM memory_records') ? read() : { rows: [] }
    ),
    release: vi.fn()
  };
  const pool = { connect: async () => db } as unknown as Pool;
  const core = new CoreMemory(pool, {
    scopes: async () => [{ kind: 'global' as const, id: 'public', label: '全局', writable: false }]
  });
  return { core, db };
}
describe('CoreMemory engine lifetime', () => {
  it('hosts the shared engine directly without a legacy document service', async () => {
    const { core } = fixture(async () => ({ rows: [] }));
    const ctx = new Context();
    const fiber = ctx.plugin(createMemoryPlugin({ core }), {});
    await fiber;
    expect(ctx.memory.core).toBe(core);
    expect(await core.list({}, { kind: 'global', id: 'public' })).toEqual([]);
    await fiber.dispose();
    expect(core.closed).toBe(true);
    await expect(core.scopes({})).rejects.toThrow('core_memory_closed');
  });
  it('drains an admitted transaction before disposing the engine', async () => {
    let finish!: () => void;
    const { core, db } = fixture(
      () =>
        new Promise((resolve) => {
          finish = () => resolve({ rows: [] });
        })
    );
    const ctx = new Context();
    const fiber = ctx.plugin(createMemoryPlugin({ core }), {});
    await fiber;
    const read = core.list({}, { kind: 'global', id: 'public' });
    await vi.waitFor(() => expect(finish).toBeDefined());
    const disposing = fiber.dispose();
    await vi.waitFor(() => expect(core.closed).toBe(true));
    expect(db.release).not.toHaveBeenCalled();
    await expect(core.scopes({})).rejects.toThrow('core_memory_closed');
    finish();
    await read;
    await disposing;
    expect(db.release).toHaveBeenCalledOnce();
  });
});
