import { createContext, useContext, type ComponentType, type ReactNode } from 'react';
import type { LucideIcon } from 'lucide-react';
import type { AutomationSection } from './sections';
export interface AutomationUIHost {
  Frame: ComponentType<{
    title: string;
    section: AutomationSection;
    sections: { value: AutomationSection; label: string; icon: LucideIcon; count?: number }[];
    onChange: (section: AutomationSection) => void;
    children: ReactNode;
    footer?: ReactNode;
    compact?: boolean;
    path?: ReactNode;
    actions?: ReactNode;
    className?: string;
    /** 页头保留在内容列内（不并入宿主窗口标题栏），侧栏以完整高度出现。 */
    inlineToolbar?: boolean;
    /** 侧栏顶部的列标题；缺省复用 title。 */
    sidebarTitle?: string;
  }>;
  QueryMessage: ComponentType<{
    signedIn: boolean;
    loading: boolean;
    error: unknown;
    empty: string;
    children: ReactNode;
    count: number;
    retry: () => unknown;
  }>;
  MessageText: ComponentType<{ text: string }>;
}
export const AutomationUIHostContext = createContext<AutomationUIHost | null>(null);
export function useAutomationUIHost() {
  const value = useContext(AutomationUIHostContext);
  if (!value) throw new Error('Automation UI host unavailable');
  return value;
}
