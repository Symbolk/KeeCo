import {
  createContext,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useSyncExternalStore
} from 'react';
import { SlotOutlet } from '@keeco/components/advanced/PluginSurface';
import { useSlotSignal } from '@keeco/client-ui';
import { composeSessionUI, type SessionUIContribution } from './session';
import type { PluginWorkspaceHost } from './workspace';

export interface SessionExtensionOwner {
  scopeKey: string;
  sessionId?: string;
  workspace?: PluginWorkspaceHost;
}
declare module '@keeco/client-ui' {
  interface SlotMap {
    'session.extensions': { kind: 'list'; scope: 'session-maybe'; owner: SessionExtensionOwner };
  }
}

class Contributions {
  private entries = new Map<object, SessionUIContribution>();
  private listeners = new Set<() => void>();
  private value: readonly SessionUIContribution[] = [];
  snapshot = () => this.value;
  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };
  set(token: object, value?: SessionUIContribution) {
    if (value === this.entries.get(token)) return;
    if (value) this.entries.set(token, value);
    else this.entries.delete(token);
    this.value = [...this.entries.values()];
    this.listeners.forEach((listener) => listener());
  }
}
const ContributionContext = createContext<Contributions | null>(null);

/** Contributions belong to the mounted, authorized slot occurrence. */
export function useSessionContribution(value: SessionUIContribution) {
  const store = useContext(ContributionContext);
  const signal = useSlotSignal();
  const token = useMemo(() => ({}), [store]);
  useLayoutEffect(() => {
    if (!signal?.aborted) store?.set(token, value);
  }, [store, token, signal, value]);
  useLayoutEffect(() => {
    const remove = () => store?.set(token);
    signal?.addEventListener('abort', remove, { once: true });
    return () => {
      signal?.removeEventListener('abort', remove);
      remove();
    };
  }, [store, token, signal]);
}

type Workspace = PluginWorkspaceHost & {
  tabs: readonly { key: string; kind: string; pluginKey?: string; view?: string }[];
  closeMany(keys: string[]): void;
};

/** Host supplies only scope and workspace operations. Plugins own state and UI. */
export function useSessionExtensions({
  scopeKey,
  sessionId,
  workspace,
  enabled = true
}: {
  scopeKey: string;
  sessionId?: string;
  workspace?: Workspace;
  enabled?: boolean;
}) {
  const store = useMemo(() => new Contributions(), [scopeKey]);
  const entries = useSyncExternalStore(store.subscribe, store.snapshot);
  const ui = composeSessionUI(enabled ? entries : []);
  const latest = useRef({ scopeKey, workspace });
  latest.current = { scopeKey, workspace };
  const active = workspace?.active;
  // Stable host operations prevent contribution publication from remounting plugins.
  const surface = useMemo(
    () =>
      enabled ? (
        <ContributionContext.Provider value={store}>
          <SlotOutlet
            name="session.extensions"
            owner={{
              scopeKey,
              sessionId,
              workspace:
                active === undefined
                  ? undefined
                  : {
                      active,
                      open: (tab) => {
                        if (latest.current.scopeKey === scopeKey)
                          latest.current.workspace?.open(tab);
                      },
                      hideIfActive: (key) => {
                        if (latest.current.scopeKey === scopeKey)
                          latest.current.workspace?.hideIfActive(key);
                      }
                    }
            }}
          />
        </ContributionContext.Provider>
      ) : null,
    [store, scopeKey, sessionId, active, enabled]
  );
  const previous = useRef({ store, views: ui.workspace });
  useEffect(() => {
    const removed =
      previous.current.store === store
        ? previous.current.views.filter(
            (old) =>
              !ui.workspace.some(
                (entry) => entry.pluginKey === old.pluginKey && entry.view === old.view
              )
          )
        : [];
    previous.current = { store, views: ui.workspace };
    const keys = workspace?.tabs
      .filter(
        (tab) =>
          tab.kind === 'plugin' &&
          removed.some((entry) => entry.pluginKey === tab.pluginKey && entry.view === tab.view)
      )
      .map((tab) => tab.key);
    if (keys?.length) workspace?.closeMany(keys);
  }, [store, ui.workspace, workspace]);
  return { ...ui, surface };
}
