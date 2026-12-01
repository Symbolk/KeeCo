import { createContext, useContext, useId, useMemo, useState, type ReactNode } from 'react';

export interface WorkspaceSidebar {
  id: string;
  open: boolean;
  toggle: () => void;
}

type SidebarKind = 'capabilities' | 'materials' | 'settings';
const WorkspaceSidebarContext = createContext<Record<SidebarKind, WorkspaceSidebar> | undefined>(
  undefined
);

function useSidebarState(): WorkspaceSidebar {
  const id = useId();
  const [open, setOpen] = useState(true);
  return useMemo(() => ({ id, open, toggle: () => setOpen((value) => !value) }), [id, open]);
}

export function WorkspaceSidebarProvider({ children }: { children: ReactNode }) {
  const capabilities = useSidebarState();
  const materials = useSidebarState();
  const settings = useSidebarState();
  const sidebars = useMemo(
    () => ({ capabilities, materials, settings }),
    [capabilities, materials, settings]
  );
  return (
    <WorkspaceSidebarContext.Provider value={sidebars}>{children}</WorkspaceSidebarContext.Provider>
  );
}

export function useWorkspaceSidebar(kind?: SidebarKind) {
  const sidebars = useContext(WorkspaceSidebarContext);
  return kind ? sidebars?.[kind] : undefined;
}
