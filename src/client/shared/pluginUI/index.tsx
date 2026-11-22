import { Service, type Context } from '@keeco/cordis';
import { createContext, lazy, useContext, type ComponentType } from 'react';
import type { SessionConnectionRequiredCardProps } from '@keeco/shared/pluginUI/connections';

/** Host facts only; surface presence never conveys resource authority. */
export interface SurfaceProps {
  connection?: SessionConnectionRequiredCardProps;
  settings?: {
    subjectId?: string;
    models?: { value: string; label: string; disabled?: boolean }[];
  };
  turn?: { calls: readonly { itemId: string; sessionId: string; kind?: string }[] };
  event?: { kind: 'memory'; sessionId: string; callItemId: string };
  project?: { id: string; active: boolean; onBrowse?: () => void };
  onLocationChange?: (href: string) => void;
}

export interface UIContribution {
  id: string;
  slot: string;
  pluginKey: string;
  version: string;
  contractVersion: 1;
  title?: string;
  order?: number;
  matches?: (props: SurfaceProps) => boolean;
  load: () => Promise<ComponentType<SurfaceProps>>;
}

export interface Binding extends UIContribution {
  generation: number;
  signal: AbortSignal;
  View: ComponentType<SurfaceProps>;
}

declare module '@keeco/cordis' {
  interface Context {
    uiSurfaces: UISurfaceRegistry;
  }
}

/** Browser contributions owned by their local Cordis scope. */
export class UISurfaceRegistry extends Service {
  private generation = 0;
  private entries: readonly Binding[] = [];
  private listeners = new Set<() => void>();
  constructor(ctx: Context) {
    super(ctx, 'uiSurfaces');
  }
  snapshot = () => this.entries;
  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };
  private publish(entries: readonly Binding[]) {
    this.entries = entries;
    for (const listener of this.listeners) listener();
  }
  register(ctx: Context, entry: UIContribution) {
    if (
      entry.contractVersion !== 1 ||
      !entry.pluginKey ||
      !entry.id ||
      !entry.slot ||
      !/^\d+\.\d+\.\d+(?:-[a-zA-Z0-9.-]+)?$/.test(entry.version)
    )
      throw new Error('Invalid UI contribution');
    if (this.entries.some((value) => value.id === entry.id))
      throw new Error('UI contribution already registered');
    const lifetime = new AbortController();
    const binding: Binding = {
      ...entry,
      generation: ++this.generation,
      signal: lifetime.signal,
      View: lazy(async () => {
        const View = await entry.load();
        lifetime.signal.throwIfAborted();
        return { default: View };
      })
    };
    return ctx.effect(() => {
      this.publish(
        [...this.entries, binding].sort(
          (a, b) => (a.order ?? 0) - (b.order ?? 0) || a.id.localeCompare(b.id)
        )
      );
      return () => {
        lifetime.abort();
        this.publish(this.entries.filter((value) => value !== binding));
      };
    });
  }
}

export const RegistryContext = createContext<UISurfaceRegistry | null>(null);

export const UIAvailabilityContext = createContext<
  { ready: boolean; error?: boolean; retry?: () => void; managementHref?: string } | undefined
>(undefined);

export const SignalContext = createContext<AbortSignal | undefined>(undefined);

export const UISurfaceProvider = RegistryContext.Provider;

export const useSurfaceSignal = () => useContext(SignalContext);
