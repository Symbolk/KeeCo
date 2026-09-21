import { useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import type { CollaborationRuntimeStatus } from '@tlaic/shared/api';
import type { PluginCombinationView, EntryContextOption } from '@tlaic/shared/api';
import { useAuth, useAuthChallenge } from '@tlaic/shared/auth';
import { useCollaborationRuntimeStatus, useSelfExecutionModels } from '@tlaic/shared/hooks';
import {
  AgentInputComposer,
  ATTACHMENT_ONLY_MESSAGE,
  composerAttachmentPreviewUrl,
  type AgentInputComposerAgent,
  type AgentInputComposerAttachment,
  type AgentInputComposerFeatures
} from '@tlaic/shared/ui';
import type { ComposerParticipant } from '../pages/agentComposerContext';
import { useCollaborationDefaults } from '../pages/collaborationDefaults';
import { PluginCombinationModal } from '../pages/PluginCombinationModal';
import { EntryModeControl, type EntryMode } from './EntryModeControl';
import { EntryContextControl } from './EntryContextControl';

export interface AgentConversationEntryProps {
  className?: string;
  placeholder?: string;
  /** Quick-start prompts; picking one seeds the composer for editing. */
  suggestions?: readonly string[];
  agents?: AgentInputComposerAgent[];
  agentsLoading?: boolean;
  features?: Partial<AgentInputComposerFeatures>;
  /** Agent the hand-off targets when the composer has no explicit selection. */
  defaultAgentId?: string;
}

/**
 * Thin hand-off adapter for pages that want the homepage composer.
 * The DOM, styles, menus and interaction rules all live in AgentInputComposer.
 */
export function AgentConversationEntry({
  agents = [],
  agentsLoading = false,
  className,
  defaultAgentId,
  features,
  placeholder,
  suggestions = []
}: AgentConversationEntryProps) {
  const navigate = useNavigate();
  const { status } = useAuth();
  const { requestLogin } = useAuthChallenge();
  const signedIn = status === 'authenticated';
  const models = useSelfExecutionModels({ enabled: signedIn, includePersonalProviders: true });
  const runtimeStatus = useCollaborationRuntimeStatus(signedIn);
  const [defaults, updateDefaults] = useCollaborationDefaults();
  const [value, setValue] = useState('');
  const [selectedParticipants, setSelectedParticipants] = useState<ComposerParticipant[]>([]);
  const [pluginCombination, setPluginCombination] = useState<PluginCombinationView>({
    collaborationPluginIds: defaults.pluginIds,
    agentOverrides: []
  });
  const [pluginModalOpen, setPluginModalOpen] = useState(false);
  const [entryMode, setEntryMode] = useState<EntryMode>('smart');
  const [entryContext, setEntryContext] = useState<EntryContextOption[]>([]);
  const [knowledgeIds, setKnowledgeIds] = useState<string[]>([]);
  const [contextOpen, setContextOpen] = useState(false);
  const [attachments, setAttachments] = useState<AgentInputComposerAttachment[]>([]);
  const pendingFilesRef = useRef(new Map<string, File>());

  function addFiles(files: File[]) {
    if (!files.length) return;
    setAttachments((current) => {
      const next = [...current];
      files.forEach((file, index) => {
        const localId = `${file.name}-${file.lastModified}-${file.size}-${current.length + index}`;
        pendingFilesRef.current.set(localId, file);
        next.push({
          localId,
          name: file.name,
          mediaType: file.type || 'application/octet-stream',
          sizeBytes: file.size,
          state: 'ready',
          previewUrl: composerAttachmentPreviewUrl(file)
        });
      });
      return next;
    });
  }

  function submit() {
    const files = [...pendingFilesRef.current.values()];
    const prompt = value.trim() || (files.length ? ATTACHMENT_ONLY_MESSAGE : '');
    if (!prompt) return;
    if (!signedIn && entryMode === 'explicit') {
      requestLogin('missing');
      return;
    }
    if (entryMode === 'explicit' && !entryContext.length && !knowledgeIds.length && !files.length) {
      setContextOpen(true);
      return;
    }
    const params = new URLSearchParams({ prompt, contextPolicy: entryMode });
    if (entryMode === 'explicit') knowledgeIds.forEach((id) => params.append('knowledge', id));
    if (!selectedParticipants.length && defaultAgentId) params.set('id', defaultAgentId);
    navigate(
      { pathname: '/agent', search: `?${params.toString()}` },
      {
        state: {
          pluginCombination,
          files,
          participants: selectedParticipants,
          entryContext: entryMode === 'explicit' ? entryContext : [],
          sendOnArrival: true
        }
      }
    );
  }

  return (
    <>
      <AgentInputComposer
        className={className}
        value={value}
        onValueChange={setValue}
        onSubmit={submit}
        headerActionsAlign="start"
        headerActions={
          <div className="entry-toolbar">
            <EntryModeControl
              value={entryMode}
              onChange={(mode) => {
                setEntryMode(mode);
                if (mode === 'explicit') {
                  if (signedIn) setContextOpen(true);
                  else requestLogin('missing');
                }
              }}
            />
            {entryMode === 'explicit' ? (
              <EntryContextControl
                value={entryContext}
                onChange={setEntryContext}
                knowledgeIds={knowledgeIds}
                onKnowledgeChange={setKnowledgeIds}
                open={contextOpen}
                onOpenChange={setContextOpen}
                disabled={!signedIn}
              />
            ) : null}
          </div>
        }
        placeholder={placeholder}
        features={features}
        suggestions={suggestions}
        connection={
          signedIn
            ? {
                status: runtimeStatus,
                label: collaborationRuntimeStatusLabel(runtimeStatus)
              }
            : undefined
        }
        pluginControl={{
          count: new Set([
            ...pluginCombination.collaborationPluginIds,
            ...pluginCombination.agentOverrides.flatMap((item) => item.addPluginIds)
          ]).size,
          onOpen: () => setPluginModalOpen(true),
          detail: '组装这次协作及各智能体要使用的插件'
        }}
        agents={agents}
        agentsLoading={agentsLoading}
        selectedParticipants={selectedParticipants}
        onSelectedParticipantsChange={setSelectedParticipants}
        attachments={attachments}
        onFilesSelected={addFiles}
        onAttachmentRemove={(localId) => {
          pendingFilesRef.current.delete(localId);
          setAttachments((current) => current.filter((item) => item.localId !== localId));
        }}
        permission={defaults.permission}
        onPermissionChange={(permission) => updateDefaults({ permission })}
        onOpenPermissionDocs={() => window.location.assign('/docs/')}
        models={models.data ?? []}
        modelProviders={models.providers}
        modelProvidersError={models.providersError}
        onModelProvidersReload={models.reloadProviders}
        onModelProviderSelect={models.loadProviderModels}
        modelsLoading={models.isLoading}
        modelsError={models.error ? '模型列表加载失败，请重试。' : undefined}
        onModelsReload={() => void models.refetch()}
        modelId={signedIn ? defaults.modelId : 'auto'}
        onModelChange={(modelId) => updateDefaults({ modelId })}
        thinking={defaults.thinking}
        onThinkingChange={(thinking) => updateDefaults({ thinking })}
        speed={defaults.speed}
        onSpeedChange={(speed) => updateDefaults({ speed })}
      />
      {pluginModalOpen ? (
        <PluginCombinationModal
          open
          combination={pluginCombination}
          agents={selectedParticipants.map((agent) => ({ id: agent.id, name: agent.name }))}
          onChange={(combination) => {
            setPluginCombination(combination);
          }}
          onClose={() => setPluginModalOpen(false)}
        />
      ) : null}
    </>
  );
}

function collaborationRuntimeStatusLabel(status: CollaborationRuntimeStatus): string {
  switch (status) {
    case 'connected':
      return '已连接';
    case 'connecting':
      return '正在连接';
    case 'degraded':
      return '连接正常，实时订阅恢复中';
    case 'reconnecting':
      return '正在重连';
    default:
      return '连接不可用';
  }
}
