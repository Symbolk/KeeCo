import type { ReactNode } from 'react';
import type { LucideIcon } from 'lucide-react';

/** Trusted session-local UI contributions; presence never grants execution permission. */
export interface SessionComposerContribution {
  key: string;
  voiceAction?: {
    label: string;
    menuLabel?: string;
    icon?: LucideIcon;
    disabledReason?: string;
    /** The shared host creates the session and carries its full draft before navigating. */
    newSession: { title: string; query: Readonly<Record<string, string>> };
    onOpen?: () => void;
  };
  controls?: ReactNode;
  voiceDisabledReason?: string;
  navigationDisabledReason?: string;
  onModelChange?: (modelId: string | undefined) => void;
  /** Non-blocking persistence. The contribution owns failure display and recovery. */
  onSubmitBackground?: () => void | Promise<void>;
}
