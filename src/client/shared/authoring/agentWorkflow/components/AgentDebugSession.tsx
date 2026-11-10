import { localizedAssetField } from '@keeco/contracts';

import { useMemo } from 'react';
import SessionAgentDebugConversation from '../../../../app/session/SessionAgentDebugConversation';
import type { AgentSpec } from '@keeco/shared/agent-lifecycle';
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
  onModelChange?: (modelCatalogId?: string) => Promise<void> | void;
  /** Live-catalog plugin selections for drafts with plugin bindings (T2). */
  resolvePluginSelections?: () => Promise<PluginProviderSelection[]>;
  onClose?: () => void;
}

export function AgentDebugSession({
  agentId,
  tenantId,
  spec,
  boundWorkflowId,
  avatarUrl,
  models,
  resolvePluginSelections,
  onClose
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
  const unavailableReason = !agentId
    ? '请先保存智能体，再开始调试'
    : !defaultModel
      ? '请先选择默认模型，再开始调试'
      : undefined;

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
      unavailableReason={unavailableReason}
    />
  );
}
