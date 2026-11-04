import { Service, type Context } from '@keeco/cordis';
import {
  Component,
  createContext,
  lazy,
  Suspense,
  useContext,
  useState,
  useSyncExternalStore,
  type ComponentType,
  type ReactNode
} from 'react';
import { Button } from '@keeco/components/basic';
import { interfaceCopy } from '@keeco/shared/interfaceCopy';
import type { SessionConnectionRequiredCardProps } from '../connections/SessionConnectionRequiredCard';

/** Host facts only; surface presence never conveys resource authority. */
export interface SurfaceProps {
  connection?: SessionConnectionRequiredCardProps;
  settings?: { subjectId?: string; models: { value: string; label: string; disabled?: boolean }[] };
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
interface Binding extends UIContribution {
  generation: number;
  signal: AbortSignal;
  View: ComponentType<SurfaceProps>;
}
declare module '@keeco/cordis' {
  interface Context {
    uiSurfaces: UISurfaceRegistry;
  }
}
/** Trusted bundled browser UI. Executable modules never come from API/market metadata. */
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
      this.publish([...this.entries, binding]);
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
const SignalContext = createContext<AbortSignal | undefined>(undefined);
export const UISurfaceProvider = RegistryContext.Provider;
export const useSurfaceSignal = () => useContext(SignalContext);
const empty: readonly Binding[] = [];
const noSubscribe = () => () => {};
class Boundary extends Component<{ children: ReactNode; retry: () => void }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  render() {
    return this.state.failed ? (
      <p role="alert">
        {interfaceCopy('视图暂不可用')}{' '}
        <Button type="text" onClick={this.props.retry}>
          {interfaceCopy('重试')}
        </Button>
      </p>
    ) : (
      this.props.children
    );
  }
}
function Surface({ binding, props }: { binding: Binding; props: SurfaceProps }) {
  const [attempt, setAttempt] = useState(0);
  const [RetryView, setRetryView] = useState(() => binding.View);
  return (
    <Boundary
      key={attempt}
      retry={() => {
        setRetryView(() =>
          lazy(async () => {
            binding.signal.throwIfAborted();
            const View = await binding.load();
            binding.signal.throwIfAborted();
            return { default: View };
          })
        );
        setAttempt((v) => v + 1);
      }}
    >
      <SignalContext.Provider value={binding.signal}>
        <Suspense fallback={<span role="status">{interfaceCopy('加载中…')}</span>}>
          <RetryView {...props} />
        </Suspense>
      </SignalContext.Provider>
    </Boundary>
  );
}
export function PluginSurface({
  slot,
  id,
  ...props
}: SurfaceProps & { slot: string; id?: string }) {
  const registry = useContext(RegistryContext);
  const availability = useContext(UIAvailabilityContext);
  const entries = useSyncExternalStore(
    registry?.subscribe ?? noSubscribe,
    registry?.snapshot ?? (() => empty)
  );
  if (availability && !availability.ready)
    return id ? (
      <p role="status">
        {interfaceCopy(availability.error ? '插件状态读取失败' : '正在读取插件状态')}{' '}
        {availability.retry && (
          <Button type="text" onClick={availability.retry}>
            {interfaceCopy('重试')}
          </Button>
        )}
      </p>
    ) : null;
  const bindings = entries.filter(
    (entry) =>
      entry.slot === slot && (!id || entry.id === id) && (!entry.matches || entry.matches(props))
  );
  if (!bindings.length)
    return id ? (
      <p role="status">
        {interfaceCopy('插件已停用或暂不可用')}
        {availability?.managementHref ? (
          <>
            {' '}
            <a href={availability.managementHref}>{interfaceCopy('插件管理')}</a>
          </>
        ) : null}
      </p>
    ) : null;
  return (
    <>
      {availability?.error && id ? (
        <p role="alert">
          {interfaceCopy('插件状态暂未更新')}{' '}
          <Button type="text" onClick={availability.retry}>
            {interfaceCopy('重试')}
          </Button>
        </p>
      ) : null}
      {bindings.map((binding) => (
        <Surface key={`${binding.id}:${binding.generation}`} binding={binding} props={props} />
      ))}
    </>
  );
}
