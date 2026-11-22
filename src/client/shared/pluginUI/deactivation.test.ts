import { expect, it, vi } from 'vitest';
import { registerPluginDeactivation, withPluginDeactivation } from './deactivation';

it('waits for matching plugin resources before disabling server capabilities', async () => {
  let finish!: () => void;
  const restored = vi.fn();
  const change = vi.fn(async () => 'disabled');
  const other = vi.fn(async () => vi.fn());
  const dispose = registerPluginDeactivation({ packageKey: 'recording' }, async () => {
    await new Promise<void>((resolve) => {
      finish = resolve;
    });
    return restored;
  });
  const disposeOther = registerPluginDeactivation({ packageKey: 'other' }, other);
  try {
    const stopping = withPluginDeactivation({ packageKey: 'recording' }, change);
    expect(change).not.toHaveBeenCalled();
    expect(other).not.toHaveBeenCalled();
    finish();
    expect(await stopping).toBe('disabled');
    expect(change).toHaveBeenCalledOnce();
    // Remains fenced until the authoritative disabled snapshot disposes the plugin.
    expect(restored).not.toHaveBeenCalled();
  } finally {
    dispose();
    disposeOther();
  }
});

it('restores the stopped client if the server rejects disabling it', async () => {
  const restore = vi.fn();
  const dispose = registerPluginDeactivation({ installationId: 'one' }, async () => restore);
  try {
    await expect(
      withPluginDeactivation({ installationId: 'one' }, async () => {
        throw new Error('stale control version');
      })
    ).rejects.toThrow('stale control version');
    expect(restore).toHaveBeenCalledOnce();
  } finally {
    dispose();
  }
});

it('does not revoke server access when a client cannot finish cleanup', async () => {
  const restore = vi.fn();
  const change = vi.fn();
  const first = registerPluginDeactivation({ bundledPluginKey: 'one' }, async () => restore);
  const second = registerPluginDeactivation({ bundledPluginKey: 'one' }, async () => {
    throw new Error('save failed');
  });
  try {
    await expect(withPluginDeactivation({ bundledPluginKey: 'one' }, change)).rejects.toThrow(
      'save failed'
    );
    expect(change).not.toHaveBeenCalled();
    expect(restore).toHaveBeenCalledOnce();
  } finally {
    first();
    second();
  }
});
