import { Context } from '@keeco/cordis';
import { useSlotSignal, type SlotRegistration } from '@keeco/client-ui';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { useEffect, useState, type ComponentType } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { UISurfaceProvider, UISurfaceRegistry } from '@keeco/shared/pluginUI';
import {
  ContributionContext,
  SessionContributions,
  useSessionContribution,
  type SessionExtensionOwner
} from '@keeco/shared/pluginUI/sessionExtensions';
import { PluginWorkspaceSurface } from '@keeco/shared/pluginUI/workspace';
import { useSessionExtensions } from './useSessionExtensions';

beforeEach(() => vi.spyOn(console, 'error').mockImplementation(() => {}));
afterEach(() => vi.restoreAllMocks());

function setup() {
  const root = new Context();
  const registry = new UISurfaceRegistry(root);
  const openWorkspace = vi.fn();
  let current!: ReturnType<typeof useSessionExtensions>;
  const register = (
    id: string,
    load: () => Promise<ComponentType<SessionExtensionOwner>>,
    options: Partial<SlotRegistration<'session.extensions'>> = {},
    provider = id
  ) =>
    registry.registerSlot(
      root,
      {
        bundledPluginKey: provider,
        moduleId: provider,
        version: '1.0.0',
        generation: 'one'
      },
      { name: 'session.extensions', id, ...options },
      load
    );
  register(
    'healthy',
    async () =>
      function Healthy(owner) {
        const [count, setCount] = useState(0);
        useSessionContribution(owner, {
          key: 'healthy',
          composer: {
            key: 'healthy',
            controls: <button onClick={() => setCount(count + 1)}>Healthy {count}</button>
          }
        });
        return null;
      }
  );
  function Host({ sessionId }: { sessionId: string }) {
    const [draft, setDraft] = useState('Unsent host draft');
    const [sent, setSent] = useState('');
    const ui = useSessionExtensions({
      scopeKey: 'same-owner',
      sessionId,
      workspace: {
        active: null,
        tabs: [],
        open: openWorkspace,
        hideIfActive: () => {},
        closeMany: () => {}
      }
    });
    current = ui;
    return (
      <>
        <input
          aria-label="Host draft"
          value={draft}
          onChange={(event) => setDraft(event.target.value)}
        />
        <button onClick={() => setSent(draft)}>Send host message</button>
        <output aria-label="Host sent">{sent}</output>
        {ui.surface}
        {ui.actions.map((action) => (
          <button key={action.key} onClick={action.onExecute}>
            {action.label}
          </button>
        ))}
        {ui.composer.map((entry) => (
          <section key={entry.key}>{entry.controls}</section>
        ))}
        {ui.timelineEntries.map((entry) => (
          <section key={entry.key}>{entry.node}</section>
        ))}
        {ui.overlays.map((entry) => (
          <section key={entry.key}>{entry.node}</section>
        ))}
        {ui.workspace.map((entry) => (
          <PluginWorkspaceSurface
            key={entry.pluginKey + entry.view}
            tab={{
              key: entry.view,
              kind: 'plugin',
              pluginKey: entry.pluginKey,
              view: entry.view,
              version: 1,
              title: entry.view
            }}
            contributions={ui.workspace}
          />
        ))}
      </>
    );
  }
  const tree = (sessionId: string) => (
    <UISurfaceProvider value={registry}>
      <Host sessionId={sessionId} />
    </UISurfaceProvider>
  );
  return {
    register,
    openWorkspace,
    ui: () => current,
    mount: () => {
      const view = render(tree('alpha'));
      return { ...view, switchSession: (sessionId: string) => view.rerender(tree(sessionId)) };
    }
  };
}

function Fragile() {
  const [broken, setBroken] = useState(false);
  if (broken) throw Error('Arbitrary plugin render failed');
  return <button onClick={() => setBroken(true)}>Break owned view</button>;
}

it.each(['composer', 'timeline', 'workspace', 'overlay'] as const)(
  'contains a %s render failure without remounting the host or another plugin',
  async (target) => {
    const env = setup();
    env.register(
      'fragile',
      async () =>
        function Extension(owner) {
          useSessionContribution(owner, {
            key: 'fragile',
            composer: target === 'composer' ? { key: 'fragile', controls: <Fragile /> } : undefined,
            timelineEntries:
              target === 'timeline'
                ? [{ key: 'card', at: '2026-11-28T00:00:00Z', node: <Fragile /> }]
                : undefined,
            workspace:
              target === 'workspace'
                ? [{ pluginKey: 'fragile', view: 'view', render: () => <Fragile /> }]
                : undefined,
            overlay: target === 'overlay' ? <Fragile /> : undefined
          });
          return null;
        }
    );
    env.mount();
    fireEvent.click(await screen.findByRole('button', { name: 'Healthy 0' }));
    const healthy = screen.getByRole('button', { name: 'Healthy 1' });
    const draft = screen.getByRole('textbox', { name: 'Host draft' });
    fireEvent.change(draft, { target: { value: 'Keep this text' } });
    fireEvent.click(await screen.findByRole('button', { name: 'Break owned view' }));
    await waitFor(() =>
      expect(screen.queryByRole('button', { name: 'Break owned view' })).toBeNull()
    );
    expect(screen.getByRole('button', { name: 'Healthy 1' })).toBe(healthy);
    expect(screen.getByRole('textbox', { name: 'Host draft' })).toBe(draft);
    expect((draft as HTMLInputElement).value).toBe('Keep this text');
    fireEvent.click(screen.getByRole('button', { name: 'Send host message' }));
    expect(screen.getByLabelText('Host sent').textContent).toBe('Keep this text');
    expect(screen.queryByRole('alert')).toBeNull();
  }
);

it.each(['action', 'model', 'background'] as const)(
  'isolates failed %s callbacks and retires their blocking controls',
  async (target) => {
    const env = setup();
    const fail = () => {
      throw Error('Plugin callback failed');
    };
    env.register(
      'fragile',
      async () =>
        function Extension(owner) {
          useSessionContribution(owner, {
            key: 'fragile',
            actions: [{ key: 'execute', label: 'Plugin action', onExecute: fail }],
            composer: {
              key: 'fragile',
              controls: <p>Fragile controls</p>,
              navigationDisabledReason: 'Plugin pending',
              onModelChange: fail,
              onSubmitBackground: async () => {
                throw Error('Async plugin failure');
              }
            }
          });
          return null;
        }
    );
    env.mount();
    await screen.findByText('Fragile controls');
    const healthy = await screen.findByRole('button', { name: 'Healthy 0' });
    const draft = screen.getByRole('textbox', { name: 'Host draft' });
    await act(async () => {
      if (target === 'action') env.ui().actions[0].onExecute();
      else if (target === 'model')
        env.ui().composer.find((entry) => entry.onModelChange)!.onModelChange!('model');
      else await env.ui().composer.find((entry) => entry.onSubmitBackground)!.onSubmitBackground!();
    });
    expect(screen.queryByText('Fragile controls')).toBeNull();
    expect(env.ui().composer.some((entry) => entry.navigationDisabledReason)).toBe(false);
    expect(screen.getByRole('textbox', { name: 'Host draft' })).toBe(draft);
    expect(screen.getByRole('button', { name: 'Healthy 0' })).toBe(healthy);
  }
);

it.each(['load', 'match', 'extension', 'workspace-function'] as const)(
  'isolates %s failures at the common extension boundary',
  async (target) => {
    const env = setup();
    const fail = () => {
      throw Error('Plugin lifecycle failed');
    };
    env.register(
      'fragile',
      async () => {
        if (target === 'load') fail();
        return function Extension(owner) {
          if (target === 'extension') fail();
          useSessionContribution(owner, {
            key: 'fragile',
            workspace: [{ pluginKey: 'fragile', view: 'broken', render: fail }]
          });
          return null;
        };
      },
      target === 'match' ? { matches: fail } : {}
    );
    env.mount();
    await screen.findByRole('button', { name: 'Healthy 0' });
    await waitFor(() => expect(env.ui().workspace).toEqual([]));
    expect(screen.queryByRole('alert')).toBeNull();
    expect(screen.queryByText('视图暂不可用')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Send host message' }));
    expect(screen.getByLabelText('Host sent').textContent).toBe('Unsent host draft');
  }
);

it('omits ambiguous plugin bindings without selecting an owner or losing unrelated extensions', async () => {
  const env = setup();
  const load = vi.fn(async () => () => <p>Ambiguous output</p>);
  env.register('same-id', load, {}, 'provider-a');
  env.register('same-id', load, {}, 'provider-b');
  env.mount();
  await screen.findByRole('button', { name: 'Healthy 0' });
  expect(load).not.toHaveBeenCalled();
  expect(screen.queryByText('Ambiguous output')).toBeNull();
  expect(screen.queryByRole('alert')).toBeNull();
});

it('cancels old session bindings and makes captured callbacks inert even if the outer scope key is reused', async () => {
  const env = setup();
  const execute = vi.fn();
  const signals: AbortSignal[] = [];
  env.register(
    'scoped',
    async () =>
      function Extension(owner) {
        const signal = useSlotSignal();
        if (signal && !signals.includes(signal)) signals.push(signal);
        useSessionContribution(owner, {
          key: 'scoped',
          actions: [{ key: 'execute', label: owner.sessionId!, onExecute: execute }]
        });
        return null;
      }
  );
  const view = env.mount();
  await screen.findByRole('button', { name: 'alpha' });
  const stale = env.ui().actions[0].onExecute;
  const draft = screen.getByRole('textbox', { name: 'Host draft' });
  view.switchSession('beta');
  await screen.findByRole('button', { name: 'beta' });
  expect(signals[0].aborted).toBe(true);
  stale();
  expect(execute).not.toHaveBeenCalled();
  expect(screen.getByRole('textbox', { name: 'Host draft' })).toBe(draft);
  fireEvent.click(screen.getByRole('button', { name: 'beta' }));
  expect(execute).toHaveBeenCalledOnce();
});

it('rejects contributions carrying another session binding', async () => {
  const env = setup();
  env.register(
    'wrong-session',
    async () =>
      function Extension(owner) {
        useSessionContribution(
          { ...owner, sessionId: 'another-session' },
          {
            key: 'wrong',
            composer: { key: 'wrong', controls: <p>Wrong session controls</p> }
          }
        );
        return null;
      }
  );
  env.mount();
  await screen.findByRole('button', { name: 'Healthy 0' });
  expect(screen.queryByText('Wrong session controls')).toBeNull();
});

it('rejects contributions without an active slot occurrence', () => {
  const owner = { scopeKey: 'scope', sessionId: 'session' };
  const store = new SessionContributions(owner);
  function Unbound() {
    useSessionContribution(owner, {
      key: 'unbound',
      composer: { key: 'controls', navigationDisabledReason: 'Must not block host' }
    });
    return null;
  }
  render(
    <ContributionContext.Provider value={store}>
      <Unbound />
    </ContributionContext.Provider>
  );
  expect(store.snapshot()).toEqual([]);
});

it('aborts and unmounts a failed occurrence so delayed workspace callbacks cannot act', async () => {
  const env = setup();
  const cleanup = vi.fn();
  let signal: AbortSignal | undefined;
  let delayed!: () => void;
  env.register(
    'fragile',
    async () =>
      function Extension(owner) {
        signal = useSlotSignal();
        useEffect(() => cleanup, []);
        delayed = () =>
          owner.workspace?.open({
            key: 'late',
            kind: 'plugin',
            pluginKey: 'fragile',
            view: 'late',
            version: 1,
            title: 'Late view'
          });
        useSessionContribution(owner, {
          key: 'fragile',
          composer: { key: 'controls', controls: <Fragile /> }
        });
        return null;
      }
  );
  env.mount();
  fireEvent.click(await screen.findByRole('button', { name: 'Break owned view' }));
  await waitFor(() => expect(cleanup).toHaveBeenCalledOnce());
  expect(signal?.aborted).toBe(true);
  delayed();
  expect(env.openWorkspace).not.toHaveBeenCalled();
  expect(await screen.findByRole('button', { name: 'Healthy 0' })).toBeTruthy();
});
