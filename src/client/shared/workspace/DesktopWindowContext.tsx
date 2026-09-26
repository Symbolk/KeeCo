import { createContext, useContext, type ReactNode } from 'react';

interface DesktopWindowValue {
  embedded: boolean;
  setCloseWarning: (warning: string | undefined) => void;
  preservesDestination: (pathname: string, search: string) => boolean;
}
export const DesktopWindowContext = createContext<DesktopWindowValue | undefined>(undefined);
export function DesktopWindowProvider({
  value,
  children
}: {
  value: DesktopWindowValue;
  children: ReactNode;
}) {
  return <DesktopWindowContext.Provider value={value}>{children}</DesktopWindowContext.Provider>;
}
export function useDesktopWindow() {
  return useContext(DesktopWindowContext);
}
