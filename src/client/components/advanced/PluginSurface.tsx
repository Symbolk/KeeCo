import {
  Component,
  lazy,
  Suspense,
  useContext,
  useState,
  useSyncExternalStore,
  type ReactNode
} from 'react';
import { Button, ContentState } from '@keeco/components/basic';
import { interfaceCopy } from '@keeco/shared/interfaceCopy';
import {
  type SurfaceProps,
  type Binding,
  RegistryContext,
  UIAvailabilityContext,
  SignalContext
} from '@keeco/shared/pluginUI/index';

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
  unavailableTitle,
  ...props
}: SurfaceProps & { slot: string; id?: string; unavailableTitle?: string }) {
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
  if (!bindings.length) {
    if (!id) return null;
    const message = interfaceCopy('插件已停用或暂不可用');
    const manage = availability?.managementHref && (
      <a href={availability.managementHref}>{interfaceCopy('插件管理')}</a>
    );
    return unavailableTitle ? (
      <ContentState layout="fill" title={unavailableTitle} description={message} actions={manage} />
    ) : (
      <p role="status">
        {message} {manage}
      </p>
    );
  }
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
