import { createContext, useContext, useId, useMemo, useState, type ReactNode } from 'react';

const CapabilitySidebarContext = createContext<
  { id: string; open: boolean; toggle: () => void } | undefined
>(undefined);

export function CapabilitySidebarProvider({ children }: { children: ReactNode }) {
  const id = useId();
  const [open, setOpen] = useState(true);
  const sidebar = useMemo(
    () => ({ id, open, toggle: () => setOpen((value) => !value) }),
    [id, open]
  );
  return (
    <CapabilitySidebarContext.Provider value={sidebar}>
      {children}
    </CapabilitySidebarContext.Provider>
  );
}

export function useCapabilitySidebar() {
  return useContext(CapabilitySidebarContext);
}
