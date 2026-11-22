import { createContext, useContext, useLayoutEffect, useMemo } from 'react';
import { useSlotSignal } from '@keeco/client-ui';
import type { SessionUIContribution } from './session';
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

export class SessionContributions {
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
export const ContributionContext = createContext<SessionContributions | null>(null);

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
