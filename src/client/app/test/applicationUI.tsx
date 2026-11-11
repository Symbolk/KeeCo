import { beforeEach, afterEach } from 'vitest';
import { cleanup, render, type RenderOptions } from '@testing-library/react';
import type { ReactNode } from 'react';
import { createApplicationUI } from '../plugins/runtime';
import { UISurfaceProvider } from '@keeco/shared/pluginUI/index';

/** Explicit host-state fixtures for UI tests; no implicit bundled activation or model execution. */
export function renderWithApplicationUI(pluginKeys: readonly string[]) {
  let runtime: ReturnType<typeof createApplicationUI>;
  beforeEach(async () => {
    runtime = createApplicationUI({
      bindings: pluginKeys.map((pluginKey) => ({
        pluginKey,
        version: '0.1.0',
        active: true,
        generation: 'test-owner'
      }))
    });
    await runtime.ready;
  });
  afterEach(async () => {
    cleanup();
    await runtime?.dispose();
  });
  function Provider({ children }: { children: ReactNode }) {
    return <UISurfaceProvider value={runtime.registry}>{children}</UISurfaceProvider>;
  }
  return (ui: ReactNode, options?: Omit<RenderOptions, 'wrapper'>) =>
    render(ui, { ...options, wrapper: Provider });
}
