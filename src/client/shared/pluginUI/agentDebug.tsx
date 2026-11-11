import { createContext, type ComponentType, type Dispatch, type SetStateAction } from 'react';
import type { AgentSpec } from '@keeco/contracts/graph-definition';
import type { PluginProviderSelection } from '@keeco/shared/api/types/agentLifecycle';
import type { AgentInputComposerModelSource } from './composer';

export interface SessionAgentDebugConversationProps {
  agentId?: string;
  spec: AgentSpec;
  boundWorkflowId?: string | null;
  agentProfile: { name: string; avatarUrl?: string };
  model?: AgentInputComposerModelSource;
  unavailableReason?: string;
  onReloadModels?: () => void;
  draftVersion?: number;
  allowDraftConversation?: boolean;
  dirty?: boolean;
  inputState?: [string, Dispatch<SetStateAction<string>>];
  /**
   * Builds the draft's plugin provider selections from live catalogs (the
   * same picker output publish uses). Required to debug a draft with plugin
   * bindings; the snapshot endpoint refuses an unresolvable binding rather
   * than silently dropping it.
   */
  resolvePluginSelections?: () => Promise<PluginProviderSelection[]>;
  onClose?: () => void;
  /** Admin console shows the real turn evidence beside the shared session. */
  showEvidence?: boolean;
  modelRequestsHref?: string;
}

/** The application supplies its existing Session implementation to authoring. */
export const AgentDebugConversationContext =
  createContext<ComponentType<SessionAgentDebugConversationProps> | null>(null);
