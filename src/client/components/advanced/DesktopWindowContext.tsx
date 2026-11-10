import { createContext, useContext, type ReactNode } from 'react';

interface DesktopWindowValue {
  embedded: boolean;
  /** The unified host already supplies global and session navigation. */
  navigationProvided?: boolean;
  /** The host supplies direct capability category navigation at this viewport. */
  capabilityNavigationProvided?: boolean;
  /** Shared titlebar destination for the application's page title and toolbar. */
  titlebarElement?: HTMLElement | null;
  /** Development UX: expose the complete static menu catalog, never grant business access. */
  catalogPreview?: boolean;
  activateApplication?: (applicationId: string, fallbackLocation: string) => void;
  setCloseWarning: (warning: string | undefined) => void;
  preservesDestination: (pathname: string, search: string) => boolean;
  /**
   * 窗口是否处于前台（激活中）。桌面宿主同时挂多个窗口时，只有前台窗口
   * 允许绑定全局租户作用域（beginActiveTenantScope），避免后台窗口在
   * 微任务延迟释放时互相覆盖。缺省视为前台（兼容非宿主渲染）。
   */
  foreground?: boolean;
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
