import { StatusNotice } from '@keeco/components/basic/StatusNotice';
import { interfaceCopy } from '@keeco/shared/interfaceCopy';
import {
  createContext,
  useCallback,
  useContext,
  useLayoutEffect,
  useState,
  type ReactNode
} from 'react';

const SidebarLoadingContext = createContext<(() => () => void) | null>(null);

export function SidebarLoadingScope({ children }: { children: ReactNode }) {
  const [pending, setPending] = useState(0);
  const register = useCallback(() => {
    setPending((count) => count + 1);
    return () => setPending((count) => count - 1);
  }, []);

  return (
    <SidebarLoadingContext.Provider value={register}>
      {pending > 0 && <LoadingNotice label={interfaceCopy('读取中…')} />}
      {children}
    </SidebarLoadingContext.Provider>
  );
}

/** Mount while an initial read is pending in the visible sidebar. */
export function SidebarLoading({ label }: { label: string }) {
  const register = useContext(SidebarLoadingContext);
  useLayoutEffect(() => register?.(), [register]);
  return register ? null : <LoadingNotice label={label} />;
}

function LoadingNotice({ label }: { label: string }) {
  return (
    <StatusNotice as="p" tone="loading" className="sess-muted" role="status">
      {label}
    </StatusNotice>
  );
}
