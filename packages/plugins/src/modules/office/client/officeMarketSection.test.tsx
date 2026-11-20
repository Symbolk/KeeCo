import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, expect, it } from 'vitest';
import { MemoryRouter } from 'react-router-dom';
import { PluginSurface } from '@keeco/components/advanced/PluginSurface';
import { UISurfaceProvider } from '@keeco/shared/pluginUI/index';
import { createApplicationUI } from '../../../../../../src/client/app/plugins/runtime';

afterEach(() => cleanup());

it('registers the templates section for the declared office version and hides other versions', async () => {
  const runtime = createApplicationUI();
  try {
    await runtime.reconcile({
      bindings: [
        { pluginKey: 'keeco.office', version: '0.1.0', active: true, generation: 'office' }
      ]
    });
    const section = runtime.registry.snapshot().find((entry) => entry.id === 'templates');
    expect(section).toMatchObject({ slot: 'market.section', title: '模板', order: 60 });
    await runtime.reconcile({
      bindings: [{ pluginKey: 'keeco.office', version: '9.9.9', active: true, generation: 'next' }]
    });
    expect(runtime.registry.snapshot().some((entry) => entry.id === 'templates')).toBe(false);
  } finally {
    await runtime.dispose();
  }
});

it('shows the existing unavailable message when the templates section is not registered', async () => {
  const runtime = createApplicationUI();
  render(
    <MemoryRouter>
      <UISurfaceProvider value={runtime.registry}>
        <PluginSurface slot="market.section" id="templates" />
      </UISurfaceProvider>
    </MemoryRouter>
  );
  expect(screen.getByRole('status').textContent).toContain('插件已停用或暂不可用');
  await runtime.dispose();
});
