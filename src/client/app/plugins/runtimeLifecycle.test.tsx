import { expect, it, vi } from 'vitest';
import { act, renderHook } from '@testing-library/react';
import { UIAvailabilityContext } from '@keeco/shared/pluginUI/index';
import {
  MeetingUIContext,
  useMeetingComposerContribution
} from '@keeco/plugins/builtin/meeting/client';
import { createApplicationUI, type UIPluginSnapshot } from './runtime';
import type { ClientModuleDescriptor } from './clientModules';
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

it('does not activate bundled modules before a host snapshot and drains meeting leases before replacement', async () => {
  const runtime = createApplicationUI();
  const snapshot = (generation: string | null): UIPluginSnapshot => ({
    bindings: [
      {
        pluginKey: 'keeco.meeting',
        version: '0.1.0',
        active: generation !== null,
        generation
      }
    ]
  });
  try {
    await runtime.ready;
    expect(runtime.registry.snapshot()).toEqual([]);
    expect(runtime.meetings.snapshot()).toBeUndefined();
    await runtime.reconcile(snapshot('first'));
    const first = runtime.meetings.resolve();
    let drained!: () => void;
    const close = vi.fn(
      () =>
        new Promise<void>((resolve) => {
          drained = resolve;
        })
    );
    const release = first.acquire(close);
    // React may unsubscribe a released binding while observing its removal.
    const unsubscribe = runtime.meetings.subscribe(() => {
      if (!runtime.meetings.snapshot()) release();
    });
    let replaced = false;
    const replacement = runtime.reconcile(snapshot('second')).then(() => {
      replaced = true;
    });
    await vi.waitFor(() => expect(close).toHaveBeenCalledOnce());
    expect(() => first.assertActive()).toThrow();
    expect(() => first.acquire(async () => {})).toThrow();
    expect(runtime.meetings.snapshot()).toBeUndefined();
    expect(replaced).toBe(false);
    drained();
    await replacement;
    unsubscribe();
    const second = runtime.meetings.resolve();
    expect(second).not.toBe(first);
    expect(second.generation).toBeGreaterThan(first.generation);
    await runtime.reconcile(snapshot('second'));
    expect(runtime.meetings.resolve()).toBe(second);
    await runtime.reconcile(snapshot(null));
    expect(runtime.meetings.snapshot()).toBeUndefined();
  } finally {
    await runtime.dispose();
  }
});

it('keeps the meeting action unavailable until the authenticated account projection is applied', async () => {
  const runtime = createApplicationUI({
    bindings: [
      {
        pluginKey: 'keeco.meeting',
        version: '0.1.0',
        active: true,
        generation: 'host'
      }
    ]
  });
  await runtime.ready;
  let ready = false;
  const view = renderHook(() => useMeetingComposerContribution(), {
    wrapper: ({ children }) => (
      <MeetingUIContext.Provider value={runtime.meetings}>
        <UIAvailabilityContext.Provider value={{ ready }}>
          {children}
        </UIAvailabilityContext.Provider>
      </MeetingUIContext.Provider>
    )
  });
  try {
    expect(view.result.current.voiceAction?.disabledReason).toBeTruthy();
    ready = true;
    view.rerender();
    expect(view.result.current.voiceAction?.disabledReason).toBeUndefined();
    ready = false;
    view.rerender();
    expect(view.result.current.voiceAction?.disabledReason).toBeTruthy();
    ready = true;
    await act(async () => {
      await runtime.reconcile({ bindings: [] });
    });
    expect(view.result.current.voiceAction?.disabledReason).toBeTruthy();
  } finally {
    view.unmount();
    await runtime.dispose();
  }
});

it('isolates failed external clients, drains replaced modules, and fences a late generation', async () => {
  const id = '01960d4d-6400-7000-8000-000000000003';
  const module = (generation: string): ClientModuleDescriptor => ({
    installationId: id,
    moduleId: '@test/external',
    version: '1.0.0',
    generation,
    format: 'dsh-client-v1',
    entry: 'client.js',
    assets: [],
    dependencies: [],
    external: []
  });
  const dispose = vi.fn();
  let resolveLate!: (value: { exports: unknown; dispose(): void }) => void;
  const loader = {
    dispose: vi.fn(),
    load: vi.fn(async (descriptor: ClientModuleDescriptor) => {
      if (descriptor.generation === 'failed') throw new Error('unavailable');
      if (descriptor.generation === 'late')
        return new Promise<{ exports: unknown; dispose(): void }>((resolve) => {
          resolveLate = resolve;
        });
      return { exports: { apply() {} }, dispose };
    })
  };
  const runtime = createApplicationUI(undefined, { loader });
  const state = (generation: string): UIPluginSnapshot => ({
    bindings: [
      { pluginKey: 'keeco.model-routing', version: '0.1.0', active: true, generation: 'host' }
    ],
    modules: [module(generation)]
  });
  try {
    await runtime.reconcile(state('failed'));
    expect(runtime.clientFailures().get(id)).toBe('client_load_failed');
    expect(runtime.registry.snapshot().some((entry) => entry.id === 'model-routing.settings')).toBe(
      true
    );
    await runtime.reconcile(state('one'));
    await runtime.reconcile(state('one'));
    expect(loader.load).toHaveBeenCalledTimes(2);
    const late = runtime.reconcile(state('late'));
    await vi.waitFor(() => expect(resolveLate).toBeTypeOf('function'));
    expect(dispose).toHaveBeenCalledTimes(1);
    const cleared = runtime.reconcile({ bindings: [] });
    const staleDispose = vi.fn();
    resolveLate({
      exports: {
        apply() {
          throw new Error('stale factory must not mount');
        }
      },
      dispose: staleDispose
    });
    await Promise.all([late, cleared]);
    expect(staleDispose).toHaveBeenCalledOnce();
    expect(runtime.registry.snapshot()).toEqual([]);
  } finally {
    await runtime.dispose();
  }
  expect(loader.dispose).toHaveBeenCalledOnce();
});
