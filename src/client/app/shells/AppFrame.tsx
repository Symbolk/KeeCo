import { createContext, useCallback, useContext, useMemo, useState, type ReactNode } from 'react';

interface AppFrameValue {
  collaborationRail: ReactNode;
  collaborationRailHeadingActions: ReactNode;
  registerCollaborationRail: (rail: ReactNode) => void;
  registerCollaborationRailHeadingActions: (actions: ReactNode) => void;
  registerNewCollaboration: (handler?: () => void) => void;
  startNewCollaboration: () => boolean;
}

const AppFrameContext = createContext<AppFrameValue | undefined>(undefined);

export function AppFrameProvider({ children }: { children: ReactNode }) {
  const [collaborationRail, setCollaborationRail] = useState<ReactNode>(null);
  const [collaborationRailHeadingActions, setCollaborationRailHeadingActions] =
    useState<ReactNode>(null);
  const [newCollaborationHandler, setNewCollaborationHandler] = useState<
    (() => void) | undefined
  >();

  const registerCollaborationRail = useCallback((rail: ReactNode) => {
    setCollaborationRail(rail);
  }, []);

  const registerCollaborationRailHeadingActions = useCallback((actions: ReactNode) => {
    setCollaborationRailHeadingActions(actions);
  }, []);

  const registerNewCollaboration = useCallback((handler?: () => void) => {
    setNewCollaborationHandler(() => handler);
  }, []);

  const startNewCollaboration = useCallback(() => {
    if (!newCollaborationHandler) return false;
    newCollaborationHandler();
    return true;
  }, [newCollaborationHandler]);

  const value = useMemo(
    () => ({
      collaborationRail,
      collaborationRailHeadingActions,
      registerCollaborationRail,
      registerCollaborationRailHeadingActions,
      registerNewCollaboration,
      startNewCollaboration
    }),
    [
      newCollaborationHandler,
      registerNewCollaboration,
      registerCollaborationRail,
      registerCollaborationRailHeadingActions,
      collaborationRail,
      collaborationRailHeadingActions,
      startNewCollaboration
    ]
  );

  return <AppFrameContext.Provider value={value}>{children}</AppFrameContext.Provider>;
}

export function useAppFrame(): AppFrameValue | undefined {
  return useContext(AppFrameContext);
}
