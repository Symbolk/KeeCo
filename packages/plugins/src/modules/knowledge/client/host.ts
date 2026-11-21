import type { ComponentType, ReactNode } from 'react';
import type { LucideIcon } from 'lucide-react';
type Scope = 'self' | 'tenant';
type Section = { value: Scope; label: string; icon: LucideIcon; count?: number };
export interface KnowledgeUIHost {
  Frame: ComponentType<{
    title: string;
    section: Scope;
    sections: Section[];
    onChange: (scope: Scope) => void;
    children: ReactNode;
    path?: ReactNode;
    actions?: ReactNode;
    footer?: ReactNode;
    className?: string;
    compact?: boolean;
    showNavigation?: boolean;
  }>;
  LayoutSwitch: ComponentType<{
    value: 'grid' | 'list';
    onChange: (value: 'grid' | 'list') => void;
  }>;
  QueryMessage: ComponentType<{
    signedIn: boolean;
    loading: boolean;
    error: unknown;
    retry: () => unknown;
    count: number;
    empty: string;
    children: ReactNode;
  }>;
}
export type KnowledgeSection = Section;
