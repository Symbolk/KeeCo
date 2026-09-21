import { createContext, useCallback, useContext, useMemo, useState, type ReactNode } from 'react';

interface AppFrameValue {
  collaborationRail: ReactNode;
  collaborationRailHeadingActions: ReactNode;
  registerCollaborationRail: (rail: ReactNode) => void;
  registerCollaborationRailHeadingActions: (actions: ReactNode) => void;
  registerNewCollaboration: (handler?: () => void) => void;
  startNewCollaboration: () => boolean;
  settingsNavHost: HTMLElement | null;
  registerSettingsNavHost: (host: HTMLElement | null) => void;
}

const AppFrameContext = createContext<AppFrameValue | undefined>(undefined);

export function AppFrameProvider({ children }: { children: ReactNode }) {
  const [collaborationRail, setCollaborationRail] = useState<ReactNode>(null);
  const [collaborationRailHeadingActions, setCollaborationRailHeadingActions] =
    useState<ReactNode>(null);
  const [settingsNavHost, setSettingsNavHost] = useState<HTMLElement | null>(null);
  const [newCollaborationHandler, setNewCollaborationHandler] = useState<
    (() => void) | undefined
  >();

  const registerCollaborationRail = useCallback((rail: ReactNode) => {
    setCollaborationRail(rail);
  }, []);

  const registerCollaborationRailHeadingActions = useCallback((actions: ReactNode) => {
    setCollaborationRailHeadingActions(actions);
  }, []);

  const registerSettingsNavHost = useCallback((host: HTMLElement | null) => {
    setSettingsNavHost(host);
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
      startNewCollaboration,
      settingsNavHost,
      registerSettingsNavHost
    }),
    [
      newCollaborationHandler,
      registerNewCollaboration,
      registerCollaborationRail,
      registerCollaborationRailHeadingActions,
      collaborationRail,
      collaborationRailHeadingActions,
      settingsNavHost,
      registerSettingsNavHost,
      startNewCollaboration
    ]
  );

  return <AppFrameContext.Provider value={value}>{children}</AppFrameContext.Provider>;
}

export function useAppFrame(): AppFrameValue | undefined {
  return useContext(AppFrameContext);
}
