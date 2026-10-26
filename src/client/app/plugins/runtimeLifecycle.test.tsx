import { expect, it } from 'vitest';
import { createApplicationUI, type UIPluginSnapshot } from './runtime';
it('disposes only changed bindings, restores stopped plugins, and rejects unknown UI versions', async () => {
  const runtime = createApplicationUI();
  const state = (routing: boolean, generation = 'one'): UIPluginSnapshot => ({
    bindings: [
      { pluginKey: 'keeco.memory', version: '0.1.0', active: true, generation: 'memory' },
      { pluginKey: 'keeco.automation', version: '0.1.0', active: true, generation: 'automation' },
      {
        pluginKey: 'keeco.model-routing',
        version: '0.1.0',
        active: routing,
        generation: routing ? generation : null
      }
    ]
  });
  try {
    await runtime.ready;
    await runtime.reconcile(state(true));
    const memory = runtime.registry.snapshot().find((b) => b.id === 'memory.calls');
    const route = runtime.registry.snapshot().find((b) => b.id === 'model-routing.settings')!;
    await runtime.reconcile(state(false));
    expect(route.signal.aborted).toBe(true);
    expect(
      runtime.registry.snapshot().find((b) => b.id === 'model-routing.settings')
    ).toBeUndefined();
    expect(runtime.registry.snapshot().find((b) => b.id === 'memory.calls')).toBe(memory);
    expect(memory?.signal.aborted).toBe(false);
    await runtime.reconcile(state(true, 'two'));
    expect(
      runtime.registry.snapshot().find((b) => b.id === 'model-routing.settings')?.signal.aborted
    ).toBe(false);
    const unsupported = state(true, 'three');
    unsupported.bindings[2]!.version = '99.0.0';
    await runtime.reconcile(unsupported);
    expect(
      runtime.registry.snapshot().find((b) => b.id === 'model-routing.settings')
    ).toBeUndefined();
    await runtime.reconcile({ bindings: [] });
    expect(runtime.registry.snapshot()).toHaveLength(0);
  } finally {
    await runtime.dispose();
  }
});
