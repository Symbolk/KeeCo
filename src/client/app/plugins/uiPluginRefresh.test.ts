import { QueryClient } from '@tanstack/react-query';
import { expect, it, vi } from 'vitest';
import { listenForUIPluginChanges, refreshUIPlugins } from './uiPluginRefresh';

it('invalidates plugin state once in the editing window and each subscribed window', async () => {
  const editing = new QueryClient();
  const other = new QueryClient();
  const local = vi.spyOn(editing, 'invalidateQueries');
  const remote = vi.spyOn(other, 'invalidateQueries');
  const stopEditing = listenForUIPluginChanges(editing);
  const stopOther = listenForUIPluginChanges(other);
  try {
    await refreshUIPlugins(editing);
    await vi.waitFor(() =>
      expect(remote).toHaveBeenCalledExactlyOnceWith({ queryKey: ['ui-plugin-state'] })
    );
    expect(local).toHaveBeenCalledExactlyOnceWith({ queryKey: ['ui-plugin-state'] });
  } finally {
    stopEditing?.();
    stopOther?.();
  }
});
