import { useCallback, useMemo, useRef } from 'react';
import AgentPage, { type AgentStudioPreviewExecutionInput } from '@tlaic/shared/agent';
import type { AgentSpec } from '@tlaic/shared/agent-lifecycle';
import type { AuthorizedModelAuthoringView } from '@tlaic/shared/api';
import {
  isUnresolvedStudioModelDependency,
  readModelDependencyId
} from '../model/conversationalTemplate';
import {
  AgentDebugConversationRuntime,
  type PreparedAgentDebugDraft
} from '../model/agentDebugConversationRuntime';

export interface ConversationalPreviewPanelProps {
  agentId?: string;
  tenantId: string;
  spec: AgentSpec;
  avatarUrl?: string;
  models: AuthorizedModelAuthoringView[];
  digest?: string;
  onModelChange?: (modelCatalogId?: string) => Promise<void> | void;
  onPrepareDebug?: () => Promise<PreparedAgentDebugDraft>;
}

function memoryBindingsFromSpec(spec: AgentSpec) {
  return spec.pluginBindings
    .filter(({ pluginDependencyId }) => pluginDependencyId.trim().toLowerCase() === 'memory')
    .map(({ id, operations }) => ({ id, operations }));
}

export function ConversationalPreviewPanel({
  agentId,
  tenantId,
  spec,
  avatarUrl,
  models,
  digest,
  onModelChange,
  onPrepareDebug
}: ConversationalPreviewPanelProps) {
  const modelDependencyId = readModelDependencyId(spec);
  const defaultModel = useMemo(() => {
    if (isUnresolvedStudioModelDependency(modelDependencyId)) return undefined;
    return models.find(
      ({ modelCatalogId }) =>
        modelCatalogId === modelDependencyId || modelCatalogId?.toLowerCase() === modelDependencyId
    );
  }, [modelDependencyId, models]);

  const previewAgentId = agentId ? `studio-preview:${agentId}` : `studio-preview:draft:${tenantId}`;
  const agentName = spec.metadata.name.trim() || '未命名智能体';
  const prepareDebugRef = useRef<() => Promise<PreparedAgentDebugDraft>>(async () => ({
    digest: digest ?? '',
    memoryBindings: memoryBindingsFromSpec(spec),
    sandbox: spec.executionRequirements.sandbox === true
  }));
  prepareDebugRef.current =
    onPrepareDebug ??
    (async () => ({
      digest: digest ?? '',
      memoryBindings: memoryBindingsFromSpec(spec),
      sandbox: spec.executionRequirements.sandbox === true
    }));
  const debugRuntime = useMemo(
    () =>
      agentId
        ? new AgentDebugConversationRuntime({
            agentId,
            prepareDraft: () => prepareDebugRef.current()
          })
        : undefined,
    [agentId]
  );
  const execute = useCallback(
    (input: AgentStudioPreviewExecutionInput) => {
      if (!debugRuntime) throw new Error('请先保存智能体，再开始真实调试');
      return debugRuntime.execute(input);
    },
    [debugRuntime]
  );
  const memoryEnabled = memoryBindingsFromSpec(spec).length > 0;

  return (
    <section className="agent-conversation-preview" aria-label="调试与预览">
      <div className="agent-conversation-preview-body">
        <AgentPage
          agentProfile={{
            name: agentName,
            avatarUrl
          }}
          studioPreview={{
            agentId: previewAgentId,
            agentName,
            systemPrompt: spec.instructions.system,
            defaultModelId: defaultModel?.modelId,
            models,
            embedded: true,
            onModelChange: onModelChange
              ? (modelCatalogId) => onModelChange(modelCatalogId)
              : undefined,
            execute: agentId ? execute : undefined,
            executionUnavailableReason: agentId
              ? undefined
              : '请先保存智能体，再调试沙箱、记忆和真实插件',
            runtimeFeatures: agentId
              ? {
                  memory: memoryEnabled,
                  sandbox: spec.executionRequirements.sandbox
                }
              : undefined
          }}
        />
      </div>
    </section>
  );
}
