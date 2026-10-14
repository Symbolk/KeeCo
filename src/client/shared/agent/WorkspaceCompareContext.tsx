import { createContext, useContext, type ReactNode } from 'react';

/** A pinned saved revision the workspace can show read-only beside the editor. */
export interface WorkspaceSnapshotTarget {
  documentId: string;
  version: number;
  digest: string;
  name: string;
  format?: string;
}
/** A hosting workspace provides these; surfaces without one simply hide the
 *  compare entries. Opening a comparison never activates or saves anything. */
export interface WorkspaceCompareActions {
  openSnapshot: (target: WorkspaceSnapshotTarget) => void;
  openTab: (key: string) => void;
}
const WorkspaceCompareContext = createContext<WorkspaceCompareActions | null>(null);
export const useWorkspaceCompare = () => useContext(WorkspaceCompareContext);
export function WorkspaceCompareProvider({
  actions,
  children
}: {
  actions: WorkspaceCompareActions | null;
  children: ReactNode;
}) {
  return (
    <WorkspaceCompareContext.Provider value={actions}>{children}</WorkspaceCompareContext.Provider>
  );
}
