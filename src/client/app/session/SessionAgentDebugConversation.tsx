import { authSubjectId } from '@keeco/shared/auth/subject';
import {
  AgentDraftConversation,
  type DraftEvidence
} from '../../shared/authoring/agentWorkflow/components/AgentDraftConversation';
import { ContentState } from '@keeco/components/basic';
import { useSessionConnectionRequests } from './useSessionConnectionRequests';
import { useSessionApi, useRemoteSession } from './SessionAccess';
import { interfaceCopy, useInterfaceLanguage } from '@keeco/shared/interfaceCopy';
import { interfaceLocale } from '@keeco/shared/interfaceLocale';
import McpInputRequests from '../genui/McpInputRequests';
import { Button as ControlButton } from '@keeco/components/basic/Controls';
import { useSessionPlugins } from '../../shared/hooks/useSessionPlugins';
import type { SessionPluginSelection } from '@keeco/contracts';
import { useRef, useState, type Dispatch, type SetStateAction, type JSX } from 'react';
import { useQuery } from '@tanstack/react-query';
import { ArrowLeft, History, MessageSquare } from 'lucide-react';
import type { AgentSessionDebugReference } from '@keeco/contracts';
import type { AgentSpec } from '../../shared/agentLifecycle/types';
import type { PluginProviderSelection } from '../../shared/api/agentLifecycle';
import { apiCommand, apiGet } from '../../shared/api';
import type { AgentAttachmentView } from '../../shared/api/types';
import { useAuth } from '../../shared/auth';
import { queryKeys } from '../../shared/hooks/queryKeys';
import { useSessionView } from './useSessionView';
import { useSessionAttachments } from './useSessionAttachments';
import SessionComposerInput from './SessionComposerInput';
import type { AgentInputComposerModelSource } from '@keeco/components/index';
import SessionTimeline from './SessionTimeline';
import SubmissionRecovery from './SubmissionRecovery';
import InteractionDock from '../genui/InteractionDock';
import { SessionAttachmentPreview } from './SessionAttachment';
import { openQuestions, orderedItems } from './sessionReducer';
import { pendingApprovals } from '../genui/approvalPresentation';

import './session.css';

export interface SessionAgentDebugConversationProps {
  agentId?: string;
  spec: AgentSpec;
  boundWorkflowId?: string | null;
  agentProfile: { name: string; avatarUrl?: string };
  model?: AgentInputComposerModelSource;
  unavailableReason?: string;
  onReloadModels?: () => void;
  modelListLoading?: boolean;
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
}

/** T8 调试历史 view row (GET /api/v1/agents/session-debug-sessions). */
interface DebugSessionHistoryEntry {
  sessionId: string;
  title: string;
  lifecycle: string;
  updatedAt: string;
}

/** Only draft capture differs. Admission, history, events and stop use the real Session chain. */
export default function SessionAgentDebugConversation({
  agentId,
  spec,
  boundWorkflowId,
  agentProfile,
  model,
  unavailableReason,
  onReloadModels,
  modelListLoading,
  draftVersion,
  allowDraftConversation,
  dirty,
  inputState,
  resolvePluginSelections,
  onClose
}: SessionAgentDebugConversationProps): JSX.Element {
  const sessionApi = useSessionApi();
  const remoteSession = useRemoteSession();
  const { answerSessionQuestions, decideRunApproval } = sessionApi;

  const interfaceLanguage = useInterfaceLanguage();
  void interfaceLanguage;
  const { user } = useAuth();
  const storageKey = `keeco:agent-debug-session:${user?.id ?? 'anonymous'}:${agentId ?? 'unsaved'}`;
  const [sessionId, updateSessionId] = useState<string | null>(() => {
    try {
      return sessionStorage.getItem(storageKey);
    } catch {
      return null;
    }
  });
  const setSessionId = (id: string | null) => {
    updateSessionId(id);
    try {
      if (id) sessionStorage.setItem(storageKey, id);
      else sessionStorage.removeItem(storageKey);
    } catch {
      /* Storage can be unavailable; the active conversation still works. */
    }
  };
  const [generation, setGeneration] = useState(0);
  const scope = `agent-debug:${agentId ?? 'unsaved'}:${generation}`;
  const session = useSessionView(sessionId, { scope, onCreated: setSessionId });
  const connectionRequests = useSessionConnectionRequests({
    sessionId,
    scopeKey: user ? `${user.tenantId}:${authSubjectId(user) ?? ''}` : undefined,
    enabled: !remoteSession && !!authSubjectId(user) && session.state.connection !== 'revoked',
    api: sessionApi
  });
  const localInput = useState('');
  const [value, setValue] = inputState ?? localInput;
  const [plugins, setPlugins] = useState<SessionPluginSelection[]>([]);
  const sessionPlugins = useSessionPlugins(plugins, setPlugins);
  const [preparing, setPreparing] = useState(false);
  const [error, setError] = useState<string>();
  const [bottomRequest, setBottomRequest] = useState(0);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [previewAttachment, setPreviewAttachment] = useState<AgentAttachmentView>();
  const intent = useRef<{ key: string; reference: AgentSessionDebugReference } | undefined>(
    undefined
  );
  // T8 统一附件组件: the same upload/restore machine as the ordinary composer.
  // Debug drafts are conversation-local — nothing persists across reloads, so
  // there is nothing to restore; the list resets when the conversation itself
  // switches (new debug round or a history pick).
  const attachmentsApi = useSessionAttachments({
    scope: 'new',
    userId: user?.id,
    scopeKey: sessionId ? `session:${sessionId}` : scope
  });
  const { attachments, handleFiles, removeAttachment, removeMany, submitRefs } = attachmentsApi;
  // T8 调试历史: debug sessions are excluded from ordinary listSessions by
  // contract — this endpoint is the only listing surface, owner-scoped.
  const debugHistory = useQuery({
    queryKey: queryKeys.agentLifecycle.debugSessions(agentId ?? 'unsaved'),
    enabled: Boolean(agentId) && Boolean(user) && historyOpen,
    queryFn: () =>
      apiGet<{ sessions: DebugSessionHistoryEntry[] }>('/api/v1/agents/session-debug-sessions', {
        inheritTenantScope: false,
        query: { agentId }
      })
  });
  const evidence: DraftEvidence[] = orderedItems(session.state).flatMap((item) => {
    if (item.kind !== 'user_message' && item.kind !== 'agent_message') return [];
    const text = (item.payload as { text?: unknown } | null)?.text;
    return typeof text === 'string' && text.trim()
      ? [{ key: item.itemId, label: item.kind === 'user_message' ? '调试输入' : '调试输出', text }]
      : [];
  });
  if (value.trim()) evidence.push({ key: 'unsent', label: '未发送的调试问题', text: value.trim() });
  const questions = openQuestions(session.state);
  const approvals = pendingApprovals(orderedItems(session.state));
  const busy = preparing || session.submitting || Boolean(session.state.liveRun);
  const showStart = !sessionId && !session.state.liveRun;
  const submissionKey = user ? `${user.id}:${sessionId ? `session:${sessionId}` : scope}` : null;

  async function submit() {
    const text = value.trim();
    if (!agentId || !text || busy || unavailableReason) return;
    if (attachments.some((item) => item.state !== 'ready')) {
      setError('请先处理未就绪的附件。');
      return;
    }
    setPreparing(true);
    setError(undefined);
    try {
      const key = JSON.stringify([text, spec, boundWorkflowId]);
      if (intent.current?.key !== key) {
        const pluginSelections = spec.pluginBindings.length
          ? await resolvePluginSelections?.()
          : undefined;
        const reference = await apiCommand<AgentSessionDebugReference>(
          '/api/v1/agents/session-debug-snapshots',
          { agentId, spec, boundWorkflowId, ...(pluginSelections ? { pluginSelections } : {}) }
        );
        intent.current = { key, reference };
      }
      const result = await session.submit({
        text,
        attachments: submitRefs,
        plugins: sessionPlugins.current,
        agentDebug: intent.current.reference
      });
      if (!result.ok) {
        setError(result.error);
        return;
      }
      intent.current = undefined;
      removeMany(attachments.map((item) => item.localId));
      setValue((current) => (current.trim() === text ? '' : current));
      setBottomRequest((current) => current + 1);
      void debugHistory.refetch();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : '无法启动调试');
    } finally {
      setPreparing(false);
    }
  }

  return (
    <div className="sess-root sess-root--embedded" aria-label={interfaceCopy('调试会话')}>
      {historyOpen ? (
        <aside className="sess-history" aria-label={interfaceCopy('调试历史')}>
          <div className="sess-history-tools">
            <ControlButton
              htmlType="button"
              className="sess-text-button"
              disabled={debugHistory.isFetching}
              onClick={() => void debugHistory.refetch()}
            >
              {interfaceCopy('刷新')}
            </ControlButton>
          </div>
          <div className="sess-history-scroll">
            <section className="sess-history-group">
              <h2>{interfaceCopy('调试会话')}</h2>
              {debugHistory.isLoading ? (
                <p className="sess-history-empty" role="status">
                  {interfaceCopy('读取中…')}
                </p>
              ) : debugHistory.error ? (
                <p className="sess-history-empty" role="alert">
                  {interfaceCopy('调试历史读取失败')}
                </p>
              ) : !debugHistory.data?.sessions.length ? (
                <p className="sess-history-empty">{interfaceCopy('暂无调试记录')}</p>
              ) : (
                <ul>
                  {debugHistory.data.sessions.map((entry) => (
                    <li key={entry.sessionId}>
                      <ControlButton
                        htmlType="button"
                        className="sess-history-entry"
                        aria-current={entry.sessionId === sessionId ? 'page' : undefined}
                        title={entry.title || interfaceCopy('未命名调试')}
                        onClick={() => {
                          if (entry.sessionId === sessionId) return;
                          setSessionId(entry.sessionId);
                          intent.current = undefined;
                          setError(undefined);
                          setValue('');
                        }}
                      >
                        <MessageSquare size={14} aria-hidden />
                        <span>{entry.title || interfaceCopy('未命名调试')}</span>
                        <small>
                          {new Date(entry.updatedAt).toLocaleDateString(interfaceLocale())}
                        </small>
                      </ControlButton>
                    </li>
                  ))}
                </ul>
              )}
            </section>
          </div>
        </aside>
      ) : null}
      <div className="sess-debug-column">
        <header className="sess-header">
          {onClose ? (
            <ControlButton
              htmlType="button"
              className="sess-icon-button"
              aria-label={interfaceCopy('返回配置')}
              onClick={onClose}
            >
              <ArrowLeft size={17} />
            </ControlButton>
          ) : null}
          <div className="sess-header-main">
            <h1>
              {agentProfile.name} · {interfaceCopy('调试')}
            </h1>
            <span className="sess-status">
              {draftVersion
                ? interfaceCopy('草稿修订 {{v0}}', { v0: draftVersion })
                : interfaceCopy('当前草稿')}
            </span>
          </div>
          <ControlButton
            htmlType="button"
            className="sess-icon-button"
            aria-label={historyOpen ? interfaceCopy('收起调试历史') : interfaceCopy('查看调试历史')}
            aria-pressed={historyOpen}
            disabled={!agentId}
            onClick={() => setHistoryOpen((current) => !current)}
          >
            <History size={17} />
          </ControlButton>
          <ControlButton
            htmlType="button"
            className="sess-text-button"
            disabled={busy || !sessionId}
            onClick={() => {
              setSessionId(null);
              setGeneration((current) => current + 1);
              intent.current = undefined;
              setError(undefined);
            }}
          >
            {interfaceCopy('新建调试')}
          </ControlButton>
        </header>
        <section
          className="sess-conversation"
          aria-label={showStart ? interfaceCopy('开始新会话') : undefined}
          data-start={showStart || undefined}
        >
          {showStart ? null : (
            <SessionTimeline
              state={session.state}
              draft={!sessionId}
              sessionKey={sessionId ?? scope}
              agentProfile={agentProfile}
              bottomRequest={bottomRequest}
              onSurfaceApplied={session.refresh}
              hasOlder={session.hasOlder}
              loadingOlder={session.loadingOlder}
              onLoadOlder={session.loadOlder}
            />
          )}
          <div className="sess-composer-wrap">
            <div className="sess-composer">
              {allowDraftConversation && agentId && draftVersion ? (
                <AgentDraftConversation
                  agentId={agentId}
                  version={draftVersion}
                  prompt={spec.instructions.system}
                  evidence={evidence}
                  dirty={Boolean(dirty || busy)}
                />
              ) : null}
              {unavailableReason || error || session.controlError ? (
                <p className="sess-notice" role="status">
                  {interfaceCopy(unavailableReason || error || session.controlError || '')}
                  {onReloadModels ? (
                    <ControlButton
                      htmlType="button"
                      className="sess-text-button"
                      disabled={modelListLoading}
                      onClick={onReloadModels}
                    >
                      {interfaceCopy('重新读取模型')}
                    </ControlButton>
                  ) : null}
                </p>
              ) : null}
              <SubmissionRecovery
                submissionKey={submissionKey}
                busy={busy}
                embedded
                onAccepted={(id, text) => {
                  setSessionId(id);
                  setValue((current) => (current === text ? '' : current));
                  intent.current = undefined;
                }}
              />
              {busy && session.state.session?.mainRunId ? (
                <McpInputRequests
                  key={session.state.session.mainRunId}
                  runId={session.state.session.mainRunId}
                  sessionId={session.state.session.id}
                />
              ) : null}
              {connectionRequests.error && (
                <ContentState
                  tone="error"
                  title={connectionRequests.error}
                  actions={
                    <ControlButton onClick={() => void connectionRequests.refresh()}>
                      {interfaceCopy('重试')}
                    </ControlButton>
                  }
                />
              )}
              <InteractionDock
                connections={connectionRequests.requests}
                onDecideConnection={connectionRequests.respond}
                questions={questions}
                approvals={approvals}
                onAnswer={async (answers) => {
                  const payload = answers.map(({ item, answer }) => ({
                    questionId: (item.payload as { questionId?: string } | null)?.questionId,
                    answer
                  }));
                  if (!sessionId || payload.some((a) => !a.questionId))
                    throw new Error('问题已失效，请刷新后重试。');
                  await answerSessionQuestions(
                    sessionId,
                    payload as { questionId: string; answer: string }[]
                  );
                  await session.refresh();
                }}
                onDecideApproval={async (request, decision, offerDigest) => {
                  try {
                    await decideRunApproval(request.runId, request.callId, {
                      requestDigest: request.requestDigest,
                      decision,
                      offerDigest
                    });
                  } finally {
                    await session.refresh();
                  }
                }}
              />
              <SessionComposerInput
                value={value}
                onValueChange={setValue}
                pluginControl={sessionPlugins.control}
                onSubmit={submit}
                submitPending={busy}
                placeholder={interfaceCopy('输入消息，调试当前草稿…')}
                inputDisabled={!agentId}
                submitDisabled={Boolean(unavailableReason)}
                onFilesSelected={handleFiles}
                attachments={attachments}
                onAttachmentPreview={setPreviewAttachment}
                onAttachmentRemove={removeAttachment}
                models={model ? [model] : []}
                modelId={model?.modelCatalogId ?? model?.modelId}
                modelReadOnly
                features={{
                  agents: false,
                  model: Boolean(model),
                  files: true,
                  extensions: true,
                  runtimeModes: false,
                  permission: false,
                  suggestions: false,
                  voice: false
                }}
                execution={{
                  busy,
                  stop: {
                    visible: true,
                    disabled: preparing || session.submitting || !session.state.liveRun,
                    onAction: () => void session.stop()
                  }
                }}
              />
              {previewAttachment ? (
                <SessionAttachmentPreview
                  purpose="input"
                  attachment={previewAttachment}
                  onClose={() => setPreviewAttachment(undefined)}
                />
              ) : null}
            </div>
          </div>
        </section>
      </div>
    </div>
  );
}
