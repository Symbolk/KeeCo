import { useSearchParams } from 'react-router-dom';

/** Keep the evidence reader's place across a round trip to the source session. */
export function useKeeSelection(key: string) {
  const [params, setParams] = useSearchParams();
  const select = (value: string) =>
    setParams(
      (previous) => {
        const next = new URLSearchParams(previous);
        if (value) next.set(key, value);
        else next.delete(key);
        return next;
      },
      { replace: true, preventScrollReset: true }
    );
  return [params.get(key) ?? '', select] as const;
}
