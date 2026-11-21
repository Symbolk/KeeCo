import type { ComponentType, ReactNode } from 'react';
import type { MemoryScope } from '@keeco/contracts';
import type { LucideIcon } from 'lucide-react';
/** Shared layout adapters only. The plugin owns resource selection and workflow. */
export interface MemoryUIHost {
  Frame: ComponentType<{
    title: string;
    section: MemoryScope;
    sections: { value: MemoryScope; label: string; icon: LucideIcon }[];
    onChange: (section: MemoryScope) => void;
    children: ReactNode;
    footer?: ReactNode;
    compact?: boolean;
    showNavigation?: boolean;
  }>;
  QueryMessage: ComponentType<{
    signedIn: boolean;
    loading: boolean;
    error: unknown;
    empty: string;
    emptyDescription?: string;
    children: ReactNode;
    count: number;
    retry: () => unknown;
  }>;
}
