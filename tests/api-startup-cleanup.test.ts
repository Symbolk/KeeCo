import { describe, expect, it } from 'vitest';
import { ApiStartupCleanup } from '../apps/api/src/startup-cleanup.js';

describe('API startup cleanup', () => {
  it('releases acquired borrowers before the Cordis root and database pool', async () => {
    const cleanup = new ApiStartupCleanup();
    const released: string[] = [];
    cleanup.ownRuntime(() => released.push('runtime'));
    cleanup.ownPool(() => released.push('pool'));
    cleanup.borrow('plugin-platform', () => released.push('plugin-platform'));
    cleanup.borrow('installed-mcp', () => released.push('installed-mcp'));
    const cause = new Error('candidate activation failed');
    await expect(cleanup.abort(cause)).rejects.toBe(cause);
    expect(released).toEqual(['installed-mcp', 'plugin-platform', 'runtime', 'pool']);
  });

  it('continues after a failed release and keeps both errors visible', async () => {
    const cleanup = new ApiStartupCleanup();
    const released: string[] = [];
    cleanup.ownRuntime(() => released.push('runtime'));
    cleanup.ownPool(() => released.push('pool'));
    cleanup.borrow('installed-mcp', () => {
      throw new Error('transport stayed open');
    });
    const cause = new Error('candidate activation failed');
    const error: unknown = await cleanup.abort(cause).catch((failure: unknown) => failure);
    expect(error).toBeInstanceOf(AggregateError);
    expect((error as AggregateError).errors).toEqual([
      cause,
      expect.objectContaining({ message: 'transport stayed open' })
    ]);
    expect(released).toEqual(['runtime', 'pool']);
  });

  it('hands ownership to Fastify close hooks after registration', async () => {
    const cleanup = new ApiStartupCleanup();
    let released = false;
    cleanup.ownRuntime(() => {
      released = true;
    });
    cleanup.handoff();
    const cause = new Error('route registration failed');
    await expect(cleanup.abort(cause)).rejects.toBe(cause);
    expect(released).toBe(false);
  });
});
