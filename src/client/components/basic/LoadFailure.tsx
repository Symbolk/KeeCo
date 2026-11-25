import {
  createContext,
  useCallback,
  useContext,
  useId,
  useLayoutEffect,
  useState,
  type ReactNode
} from 'react';
import { interfaceCopy as copy, useInterfaceLanguage } from '@keeco/shared/interfaceCopy';
import { Button } from './Controls';
import { StatusNotice } from './StatusNotice';
import { Disclosure } from './Disclosure';

type Retry = () => unknown;
type Failure = {
  title: ReactNode;
  description?: ReactNode;
  onRetry?: Retry;
  isFetching?: boolean;
};
type Register = (id: string, failure: Failure) => () => void;
const FailureContext = createContext<Register | null>(null);

/** Only mounted read failures belong to this page or overlay. Commands keep their local feedback. */
export function LoadFailureScope({ children }: { children: ReactNode }) {
  const [failures, setFailures] = useState(() => new Map<string, Failure>());
  const register = useCallback<Register>((id, failure) => {
    setFailures((current) => new Map(current).set(id, failure));
    return () =>
      setFailures((current) => {
        const next = new Map(current);
        next.delete(id);
        return next;
      });
  }, []);
  return (
    <FailureContext.Provider value={register}>
      {failures.size > 0 && <FailureNotice failures={failures} />}
      {children}
    </FailureContext.Provider>
  );
}

export function LoadFailure({ title, description, onRetry, isFetching }: Failure) {
  const register = useContext(FailureContext);
  const id = useId();
  useLayoutEffect(
    () => register?.(id, { title, description, onRetry, isFetching }),
    [register, id, title, description, onRetry, isFetching]
  );
  return register ? null : (
    <FailureNotice failures={new Map([[id, { title, description, onRetry, isFetching }]])} />
  );
}

function FailureNotice({ failures }: { failures: Map<string, Failure> }) {
  useInterfaceLanguage();
  const [pending, setPending] = useState(() => new Set<Retry>());
  const entries: [string, Failure][] = [];
  const seen = new Map<ReactNode, Set<ReactNode>>();
  const retries = new Set<Retry>();
  let fetching = false;
  for (const [id, failure] of failures) {
    const descriptions = seen.get(failure.title) ?? new Set<ReactNode>();
    if (!descriptions.has(failure.description)) {
      entries.push([id, failure]);
      descriptions.add(failure.description);
      seen.set(failure.title, descriptions);
    }
    if (failure.onRetry) {
      if (failure.isFetching || pending.has(failure.onRetry)) fetching = true;
      else retries.add(failure.onRetry);
    }
  }
  const first = entries[0]![1];
  async function retryFailed() {
    setPending((current) => new Set([...current, ...retries]));
    await Promise.allSettled(
      [...retries].map(async (retry) => {
        try {
          await retry();
        } finally {
          setPending((current) => {
            const next = new Set(current);
            next.delete(retry);
            return next;
          });
        }
      })
    );
  }
  return (
    <StatusNotice
      className="load-failure-notice"
      tone="warning"
      role="alert"
      aria-live="polite"
      actions={
        (fetching || retries.size > 0) && (
          <Button disabled={!retries.size} loading={!retries.size} onClick={retryFailed}>
            {copy('重试')}
          </Button>
        )
      }
    >
      {entries.length === 1 ? (
        <>
          {first.title}
          {first.description && <div>{first.description}</div>}
        </>
      ) : (
        <Disclosure>
          <Disclosure.Summary>
            {copy('有 {{count}} 项内容加载失败', { count: entries.length })}
          </Disclosure.Summary>
          <ul>
            {entries.map(([id, item]) => (
              <li key={id}>
                {item.title}
                {item.description && <div>{item.description}</div>}
              </li>
            ))}
          </ul>
        </Disclosure>
      )}
    </StatusNotice>
  );
}
