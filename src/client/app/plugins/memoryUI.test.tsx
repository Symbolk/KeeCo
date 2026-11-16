import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { ConfigProvider } from 'antd';
import { createApplicationUI } from './runtime';
import { PluginSurface } from '@keeco/components/advanced/PluginSurface';
import { UISurfaceProvider } from '@keeco/shared/pluginUI/index';
const api = vi.hoisted(() => vi.fn());
vi.mock('@keeco/shared/api/client', () => ({ apiQuery: api }));
afterEach(() => {
  cleanup();
  api.mockReset();
});
it('memory owns its call, project and preview surfaces and unload cancels an open call record request', async () => {
  const runtime = createApplicationUI({
    bindings: ['keeco.memory', 'keeco.model-routing', 'keeco.automation'].map((pluginKey) => ({
      pluginKey,
      version: '0.1.0',
      active: true,
      generation: 'test-owned'
    }))
  });
  try {
    await runtime.ready;
    expect(
      runtime.registry
        .snapshot()
        .map((entry) => entry.id)
        .sort()
    ).toEqual(
      [
        'memory.calls',
        'memory.project',
        'memory.preview',
        'model-routing.settings',
        'automation.directory',
        'automation.preview'
      ].sort()
    );
    let options: { signal: AbortSignal } | undefined;
    api.mockImplementation((_path, requestOptions) => {
      options = requestOptions;
      return new Promise(() => {});
    });
    render(
      <ConfigProvider theme={{ token: { motion: false } }}>
        <UISurfaceProvider value={runtime.registry}>
          <PluginSurface
            slot="session.event"
            event={{ kind: 'memory', sessionId: 'session', callItemId: 'model' }}
          />
        </UISurfaceProvider>
      </ConfigProvider>
    );
    const details = (await screen.findByText('已载入记忆')).closest('details')!;
    details.open = true;
    fireEvent(details, new Event('toggle'));
    await waitFor(() => expect(api).toHaveBeenCalledOnce());
    expect(api.mock.calls[0]?.[0]).toContain('/memory-calls/model');
    expect(options?.signal.aborted).toBe(false);
    await act(async () => {
      await runtime.dispose();
    });
    expect(options?.signal.aborted).toBe(true);
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.queryByRole('button', { name: '使用的记忆' })).toBeNull();
  } finally {
    await runtime.dispose();
  }
});
