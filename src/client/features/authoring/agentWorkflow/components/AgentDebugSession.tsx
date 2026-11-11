import { localizedAssetField } from '@keeco/contracts';

import { useMemo } from 'react';
import SessionAgentDebugConversation, {
  type SessionAgentDebugConversationProps
} from '../../../../app/session/SessionAgentDebugConversation';
import type { AgentSpec } from '@keeco/features/agent/lifecycle';
import type { AuthorizedModelAuthoringView, PluginProviderSelection } from '@keeco/shared/api';
import {
  isUnresolvedStudioModelDependency,
  readModelDependencyId
} from '../model/conversationalTemplate';

export interface AgentDebugSessionProps {
  agentId?: string;
  tenantId: string;
  spec: AgentSpec;
  boundWorkflowId?: string;
  avatarUrl?: string;
  models: AuthorizedModelAuthoringView[];
  allowDraftConversation?: boolean;
  dirty?: boolean;
  draftVersion?: number;
  modelListLoading?: boolean;
  modelListFailed?: boolean;
  onReloadModels?: () => void;
  inputState?: SessionAgentDebugConversationProps['inputState'];
  onModelChange?: (modelCatalogId?: string) => Promise<void> | void;
  /** Live-catalog plugin selections for drafts with plugin bindings (T2). */
  resolvePluginSelections?: () => Promise<PluginProviderSelection[]>;
  onClose?: () => void;
  showEvidence?: boolean;
  modelRequestsHref?: string;
}

export function AgentDebugSession({
  agentId,
  tenantId,
  spec,
  boundWorkflowId,
  avatarUrl,
  models,
  modelListLoading,
  modelListFailed,
  onReloadModels,
  inputState,
  draftVersion,
  dirty,
  allowDraftConversation,
  resolvePluginSelections,
  onClose,
  showEvidence,
  modelRequestsHref
}: AgentDebugSessionProps) {
  const modelDependencyId = readModelDependencyId(spec);
  const defaultModel = useMemo(() => {
    if (isUnresolvedStudioModelDependency(modelDependencyId)) return undefined;
    return models.find(
      ({ modelCatalogId }) =>
        modelCatalogId === modelDependencyId || modelCatalogId?.toLowerCase() === modelDependencyId
    );
  }, [modelDependencyId, models]);
  const previewAgentId = agentId ? `studio-preview:${agentId}` : `studio-preview:draft:${tenantId}`;
  const agentName = localizedAssetField(spec.metadata, 'name').trim() || '未命名智能体';
  let unavailableReason: string | undefined;
  if (!agentId) unavailableReason = '请先保存智能体，再开始调试';
  else if (modelListFailed) unavailableReason = '已授权模型读取失败';
  else if (!defaultModel && modelListLoading) unavailableReason = '正在读取已授权模型…';
  else if (!models.length) unavailableReason = '当前没有可用于调试的已授权模型';
  else if (!defaultModel) unavailableReason = '请先选择默认模型，再开始调试';

  return (
    <SessionAgentDebugConversation
      key={previewAgentId}
      agentId={agentId}
      spec={spec}
      boundWorkflowId={boundWorkflowId ?? null}
      agentProfile={{ name: agentName, avatarUrl }}
      model={defaultModel}
      resolvePluginSelections={resolvePluginSelections}
      onClose={onClose}
      allowDraftConversation={allowDraftConversation}
      dirty={dirty}
      draftVersion={draftVersion}
      inputState={inputState}
      onReloadModels={
        agentId && unavailableReason && !modelListLoading ? onReloadModels : undefined
      }
      unavailableReason={unavailableReason}
      showEvidence={showEvidence}
      modelRequestsHref={modelRequestsHref}
    />
  );
}
