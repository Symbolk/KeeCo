import { OfficePreviewProvider, useOfficePreview } from '../../shared/agent/OfficePreview';
import { apiQuery } from '../../shared/api';
import type { FileEntry } from '../workspace/FileEntries';
import { useDocumentSplit } from '../pages/useDocumentSplit';
import { DocumentCollaborationSync } from './DocumentCollaborationSync';
import { SessionDocumentPane } from './SessionDocumentPane';
import '../pages/AgentDocumentLayout.css';
import { createPortal } from 'react-dom';
import { useDesktopWindow } from '../../shared/workspace/DesktopWindowContext';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Dropdown, Input, Modal } from 'antd';
import {
  Archive,
  Files,
  GitBranch,
  MoreHorizontal,
  PanelLeft,
  Target,
  Users,
  X
} from 'lucide-react';
import { useLocation, useNavigate, useOutletContext, useParams } from 'react-router-dom';
import { useAuth, useAuthChallenge } from '@tlaic/shared/auth';
import { readAgentMentionNavigationState, type AgentLaunchSummary } from '../agentLaunchNavigation';
import { readSkillLaunchNavigationState } from '../skillLaunchNavigation';
import {
  answerSessionQuestion,
  archiveSession,
  restoreSession,
  decideRunApproval,
  compactSessionContext
} from './sessionApi';
import SessionComposerAdapter from './SessionComposerAdapter';
import SessionTimeline from './SessionTimeline';
import WorkflowSessionActions, { workflowExecutionOf } from './WorkflowSessionActions';
import InputQueue from './InputQueue';
import InteractionDock from './InteractionDock';
import { pendingApprovals } from './approvalPresentation';
import ArtifactPane from './ArtifactPane';
import ParticipantPane from './ParticipantPane';
import GoalPane from './GoalPane';
import ForkPane from './ForkPane';
import { useSessionView } from './useSessionView';
import {
  artifactItems,
  openQuestions,
  orderedItems,
  pendingSteers,
  queuedInputs
} from './sessionReducer';
import type { SessionLayoutContext } from './SessionLayout';

type Panel = 'artifacts' | 'participants' | 'goals' | 'fork';
const panelNames: Record<Panel, string> = {
  artifacts: '产物',
  participants: '参与方',
  goals: '目标',
  fork: '会话分支'
};

export default function SessionPage() {
  const { user } = useAuth();
  return (
    <OfficePreviewProvider key={`${user?.tenantId}:${user?.id}`}>
      <SessionPageContent />
    </OfficePreviewProvider>
  );
}

function SessionPageContent() {
  const { user, status: authStatus } = useAuth();
  const { requestLogin } = useAuthChallenge();
  const desktopWindow = useDesktopWindow();
  const { sessionId } = useParams<{ sessionId: string }>();
  const session = useSessionView(sessionId ?? null);
  const layout = useOutletContext<SessionLayoutContext | undefined>();
  const navigate = useNavigate();
  const location = useLocation();
  const office = useOfficePreview();
  const documentSplit = useDocumentSplit(office.officePreviewOpen);
  const documentQuery = new URLSearchParams(location.search);
  const requestedDocumentId = documentQuery.get('documentId') || '';
  const requestedAttachmentId = documentQuery.get('attachmentId') || '';
  const documentScope =
    requestedDocumentId || requestedAttachmentId
      ? `${user?.tenantId}:${user?.id}:document:${requestedDocumentId || requestedAttachmentId}`
      : `${user?.tenantId}:${user?.id}:session:${sessionId || 'new'}`;
  const { setOfficeCollaborationId, openOfficePreview } = office;
  useEffect(() => {
    setOfficeCollaborationId(documentScope);
  }, [setOfficeCollaborationId, documentScope]);
  useEffect(() => {
    if (!user || (!requestedDocumentId && !requestedAttachmentId)) return;
    const controller = new AbortController();
    void apiQuery<FileEntry>('/api/v1/files/entry', {
      query: {
        kind: requestedDocumentId ? 'document' : 'attachment',
        id: requestedDocumentId || requestedAttachmentId
      },
      signal: controller.signal
    })
      .then((entry) => {
        if (!controller.signal.aborted)
          openOfficePreview({
            documentId: entry.kind === 'document' ? entry.id : undefined,
            attachmentId: entry.kind === 'attachment' ? entry.id : undefined,
            name: entry.name
          });
      })
      .catch(() => {
        if (!controller.signal.aborted)
          setDocumentOpenError('无法打开这份文档，请检查文件权限后重试。');
      });
    return () => controller.abort();
  }, [user?.id, user?.tenantId, requestedDocumentId, requestedAttachmentId, openOfficePreview]);
  const [documentOpenError, setDocumentOpenError] = useState('');
  const workingDocumentId = office.officeFile?.documentId || office.officeDocumentId;

  const launchState =
    location.state && typeof location.state === 'object'
      ? (location.state as { launchPrompt?: unknown })
      : {};
  const launchPrompt =
    typeof launchState.launchPrompt === 'string' ? launchState.launchPrompt : undefined;
  const launchAgent = readAgentMentionNavigationState(location.state);
  const launchSkill = readSkillLaunchNavigationState(location.state);
  const [agentSelection, setAgentSelection] = useState<{
    locationKey: string;
    agent: AgentLaunchSummary | undefined;
  }>();
  const selectedAgent =
    agentSelection?.locationKey === location.key ? agentSelection.agent : launchAgent;
  const [panel, setPanel] = useState<Panel | null>(null);
  const [artifactPrefill, setArtifactPrefill] = useState<{
    text: string;
    key: number;
    sessionId: string;
    resourceReference: { resourceId: string; versionRef: string };
  }>();
  const [artifactFocus, setArtifactFocus] = useState<{ resourceId: string; key: number }>();
  const [archiveError, setArchiveError] = useState<string>();
  const [editingTitle, setEditingTitle] = useState(false);
  const [titleDraft, setTitleDraft] = useState('');
  const [titleError, setTitleError] = useState<string>();
  const [savingTitle, setSavingTitle] = useState(false);
  const [changingLifecycle, setChangingLifecycle] = useState(false);
  const activeSession = useRef(sessionId);
  activeSession.current = sessionId;
  const [summaryRange, setSummaryRange] = useState<number | null>(null);
  const [summaryText, setSummaryText] = useState('');
  const [savingSummary, setSavingSummary] = useState(false);
  const [summaryError, setSummaryError] = useState<string>();
  useEffect(() => {
    setPanel(null);
    setArtifactFocus(undefined);
    setArchiveError(undefined);
    setEditingTitle(false);
    setTitleError(undefined);
    setSavingTitle(false);
    setChangingLifecycle(false);
    setArtifactPrefill(undefined);
    setSummaryRange(null);
    setSummaryText('');
    setSummaryError(undefined);
  }, [sessionId]);
  const state = session.state;
  const workflowExecutionId = workflowExecutionOf(state);
  const queue = useMemo(() => queuedInputs(state), [state]);
  const steers = useMemo(() => pendingSteers(state), [state]);
  const artifacts = useMemo(() => artifactItems(state), [state]);
  const artifactCount = new Set(
    artifacts.map(
      (item) => (item.payload as { resourceId?: string } | null)?.resourceId ?? item.itemId
    )
  ).size;
  const questions = useMemo(() => openQuestions(state), [state]);
  const approvals = useMemo(() => pendingApprovals(orderedItems(state)), [state]);
  const waiting = questions.some(
    (item) => (item.payload as { blocking?: string } | null)?.blocking === 'run'
  );
  const changeLifecycle = async () => {
    if (!sessionId || !state.session || changingLifecycle) return;
    const restoring = state.session.lifecycle === 'archived';
    setChangingLifecycle(true);
    setArchiveError(undefined);
    try {
      await (restoring ? restoreSession : archiveSession)(sessionId, state.session.revision);
      if (activeSession.current !== sessionId) return;
      layout?.refreshHistory();
      if (restoring) await session.refresh();
      else navigate('/session');
    } catch {
      if (activeSession.current !== sessionId) return;
      setArchiveError(
        restoring ? '恢复未完成，请刷新后重试。' : '归档未完成，请检查当前任务是否已结束。'
      );
      await session.refresh();
    } finally {
      if (activeSession.current === sessionId) setChangingLifecycle(false);
    }
  };
  const answer = async (questionId: string | undefined, text: string) => {
    if (!sessionId || !questionId) throw new Error('问题已失效，请刷新后重试。');
    await answerSessionQuestion(sessionId, questionId, { answer: text, followUp: true });
    await session.refresh();
  };
  const decideApproval = async (
    runId: string,
    callId: string,
    requestDigest: string,
    decision: 'approved' | 'rejected'
  ) => {
    // A failure (stale digest, already-decided, run ended) surfaces through
    // refresh: the item payload then carries the durable truth.
    try {
      await decideRunApproval(runId, callId, { requestDigest, decision });
    } finally {
      await session.refresh();
    }
  };
  const changePanel = (value: Panel) => setPanel((current) => (current === value ? null : value));
  const header = (
    <header className="sess-header">
      {layout ? (
        <button
          type="button"
          className="sess-icon-button"
          aria-label={layout.historyOpen ? '收起会话历史' : '展开会话历史'}
          onClick={layout.toggleHistory}
        >
          <PanelLeft size={17} />
        </button>
      ) : null}
      <div className="sess-header-main">
        <h1 title={state.session?.title}>
          {state.session
            ? state.session.title.trim() || '未命名会话'
            : sessionId
              ? '会话'
              : '新会话'}
        </h1>
        {state.session?.lifecycle === 'archived' ? (
          <span className="sess-status">已归档</span>
        ) : state.session?.dispatchPaused ? (
          <span className="sess-status">已暂停</span>
        ) : approvals.length ? (
          <span className="sess-status">等待确认</span>
        ) : waiting ? (
          <span className="sess-status">等待回应</span>
        ) : state.liveRun ? (
          <span className="sess-status">
            <span className="sess-live-dot" />
            处理中
          </span>
        ) : null}
      </div>
      <div className="sess-header-actions">
        {artifacts.length ? (
          <button
            type="button"
            className="sess-toolbar-button"
            aria-pressed={panel === 'artifacts'}
            onClick={() => changePanel('artifacts')}
          >
            <Files size={15} />
            产物 <span>{artifactCount}</span>
          </button>
        ) : null}
        {state.session?.dispatchPaused ? (
          <button
            type="button"
            className="sess-toolbar-button"
            onClick={() => void session.resume()}
          >
            继续
          </button>
        ) : null}
        {waiting && !state.session?.dispatchPaused ? (
          <button type="button" className="sess-toolbar-button" onClick={() => void session.stop()}>
            停止等待
          </button>
        ) : null}
        {sessionId ? (
          <Dropdown
            trigger={['click']}
            menu={{
              items: [
                { key: 'artifacts', label: '查看产物', icon: <Files size={15} /> },
                { key: 'goals', label: '目标与续行', icon: <Target size={15} /> },
                { key: 'fork', label: '建立分支', icon: <GitBranch size={15} /> },
                { key: 'participants', label: '参与与权限', icon: <Users size={15} /> },
                ...(state.role === 'owner'
                  ? [
                      { key: 'rename', label: '重命名会话' },
                      {
                        key: 'compact',
                        label: '保存会话摘要',
                        disabled: Boolean(state.liveRun) || state.eventHead < 0
                      }
                    ]
                  : []),
                ...(state.role === 'owner'
                  ? [
                      { type: 'divider' as const },
                      {
                        key: 'archive',
                        label: state.session?.lifecycle === 'archived' ? '恢复会话' : '归档会话',
                        disabled: changingLifecycle,
                        icon: <Archive size={15} />
                      }
                    ]
                  : [])
              ],
              onClick: ({ key }) => {
                if (key === 'archive') void changeLifecycle();
                else if (key === 'rename') {
                  setTitleDraft(state.session?.title ?? '');
                  setTitleError(undefined);
                  setEditingTitle(true);
                } else if (key === 'compact') {
                  setSummaryRange(state.eventHead);
                  setSummaryError(undefined);
                } else changePanel(key as Panel);
              }
            }}
          >
            <button type="button" className="sess-icon-button" aria-label="会话操作">
              <MoreHorizontal size={18} />
            </button>
          </Dropdown>
        ) : null}
      </div>
    </header>
  );
  return (
    <DocumentCollaborationSync
      key={workingDocumentId || 'no-document'}
      documentId={workingDocumentId}
    >
      {documentOpenError ? (
        <p role="alert" className="sess-notice">
          {documentOpenError}
        </p>
      ) : null}
      {desktopWindow?.embedded
        ? desktopWindow.titlebarElement && createPortal(header, desktopWindow.titlebarElement)
        : header}
      {state.connection === 'offline' || state.connection === 'revoked' ? (
        <div className="sess-connection-banner" role="status">
          {state.connection === 'revoked'
            ? '会话访问权限已失效'
            : '连接中断，正在恢复显示；执行状态以服务端记录为准'}
        </div>
      ) : null}
      <section
        ref={documentSplit.ref}
        className="agent-document-workspace sess-document-workspace"
        style={documentSplit.style}
        data-document-layout={documentSplit.mode}
        aria-label="文档与会话"
      >
        <SessionDocumentPane
          resize={documentSplit.resize}
          editable={
            state.session?.lifecycle !== 'archived' &&
            state.connection !== 'revoked' &&
            (!sessionId || ['owner', 'editor'].includes(state.role ?? ''))
          }
        />
        <div
          className="sess-workspace agent-document-conversation"
          data-panel-open={Boolean(panel)}
        >
          <div className="sess-conversation">
            {session.hasOlder ? (
              <button
                type="button"
                className="sess-chip-button"
                disabled={session.loadingOlder}
                onClick={() => void session.loadOlder()}
              >
                {session.loadingOlder ? '正在加载…' : '加载更早的消息'}
              </button>
            ) : null}
            {!user ? (
              <div className="sess-load-state" role="status">
                <p>{authStatus === 'loading' ? '正在验证登录状态…' : '登录后继续查看会话。'}</p>
                {authStatus !== 'loading' ? (
                  <button
                    type="button"
                    className="sess-chip-button"
                    onClick={() => requestLogin('manual')}
                  >
                    登录 KeeCo
                  </button>
                ) : null}
              </div>
            ) : state.status === 'error' ? (
              <div className="sess-load-state" role="alert">
                <p>{state.error ?? '会话读取失败'}</p>
                <button
                  type="button"
                  className="sess-chip-button"
                  onClick={() => void session.refresh()}
                >
                  重新加载
                </button>
              </div>
            ) : (
              <SessionTimeline
                state={state}
                draft={!sessionId}
                onSurfaceApplied={() => void session.refresh()}
                onOpenArtifact={(resourceId) => {
                  setArtifactFocus((prior) => ({ resourceId, key: (prior?.key ?? 0) + 1 }));
                  setPanel('artifacts');
                }}
              >
                {user && sessionId && workflowExecutionId && state.connection !== 'revoked' ? (
                  <WorkflowSessionActions
                    key={`${sessionId}:${workflowExecutionId}`}
                    sessionId={sessionId}
                    executionId={workflowExecutionId}
                    readOnly={
                      state.session?.lifecycle !== 'open' ||
                      !['owner', 'editor'].includes(state.role ?? '')
                    }
                    onSettled={session.refresh}
                  />
                ) : null}
              </SessionTimeline>
            )}
            <div className="sess-composer-context">
              {user && state.connection !== 'revoked' ? (
                <InteractionDock
                  questions={questions}
                  approvals={approvals}
                  onAnswer={(item, text) =>
                    answer((item.payload as { questionId?: string } | null)?.questionId, text)
                  }
                  onDecideApproval={(request, decision) =>
                    decideApproval(request.runId, request.callId, request.requestDigest, decision)
                  }
                />
              ) : null}
              <InputQueue
                queued={queue}
                steers={steers}
                onWithdraw={(inputId) => {
                  void session.withdraw(inputId);
                }}
              />
              {session.controlError || archiveError ? (
                <p className="sess-notice" role="alert">
                  {session.controlError ?? archiveError}
                </p>
              ) : null}
            </div>
            <SessionComposerAdapter
              key={sessionId ?? 'new'}
              scope={sessionId ? `session:${sessionId}` : 'new'}
              session={session}
              agentId={selectedAgent?.id}
              agentName={selectedAgent?.name}
              onAgentChange={(agent) => setAgentSelection({ locationKey: location.key, agent })}
              prefill={
                artifactPrefill && artifactPrefill.sessionId === sessionId
                  ? artifactPrefill
                  : launchSkill
                    ? { text: '', key: location.key, skillReference: launchSkill }
                    : launchPrompt
                      ? { text: launchPrompt, key: location.key }
                      : undefined
              }
              locked={state.session?.lifecycle === 'archived' || state.connection === 'revoked'}
            />
          </div>
          {panel ? (
            <aside className="sess-side" data-panel={panel} aria-label={panelNames[panel]}>
              {panel !== 'artifacts' ? (
                <div className="sess-side-head">
                  <h2>{panelNames[panel]}</h2>
                  <button
                    type="button"
                    className="sess-icon-button"
                    aria-label="关闭面板"
                    onClick={() => setPanel(null)}
                  >
                    <X size={17} />
                  </button>
                </div>
              ) : null}
              <div className="sess-side-content">
                {panel === 'artifacts' ? (
                  <ArtifactPane
                    artifacts={artifacts}
                    focus={artifactFocus}
                    onClose={() => setPanel(null)}
                    onReference={(resourceReference) => {
                      if (!sessionId) return;
                      setArtifactPrefill((prior) => ({
                        text: '继续修改这份产物：',
                        key: (prior?.key ?? 0) + 1,
                        sessionId,
                        resourceReference
                      }));
                    }}
                  />
                ) : null}
                {panel === 'fork' && sessionId ? (
                  <ForkPane
                    sessionId={sessionId}
                    throughSeq={state.eventHead}
                    onCreated={(id) => navigate(`/session/${id}`)}
                    onOpen={(id) => navigate(`/session/${id}`)}
                    role={state.role}
                  />
                ) : null}
                {panel === 'goals' && sessionId ? (
                  <GoalPane
                    key={sessionId}
                    sessionId={sessionId}
                    role={state.role}
                    revision={state.eventHead}
                    paused={state.session?.dispatchPaused ?? false}
                  />
                ) : null}
                {panel === 'participants' ? (
                  <ParticipantPane
                    sessionId={sessionId ?? null}
                    role={state.role}
                    policyRevision={state.policyRevision}
                  />
                ) : null}
              </div>
            </aside>
          ) : null}
        </div>
      </section>
      <Modal
        title="重命名会话"
        open={editingTitle}
        confirmLoading={savingTitle}
        okText="保存名称"
        cancelText="取消"
        okButtonProps={{ disabled: !titleDraft.trim() }}
        onCancel={() => {
          if (!savingTitle) setEditingTitle(false);
        }}
        onOk={async () => {
          if (!sessionId || savingTitle || !titleDraft.trim()) return;
          setSavingTitle(true);
          setTitleError(undefined);
          try {
            await session.rename(titleDraft.trim());
            if (activeSession.current !== sessionId) return;
            setEditingTitle(false);
            layout?.refreshHistory();
          } catch {
            if (activeSession.current === sessionId)
              setTitleError('名称未保存，请核对最新会话状态后重试。');
          } finally {
            if (activeSession.current === sessionId) setSavingTitle(false);
          }
        }}
      >
        <Input
          aria-label="会话名称"
          value={titleDraft}
          maxLength={200}
          onChange={(event) => setTitleDraft(event.target.value)}
        />
        {titleError ? <p role="alert">{titleError}</p> : null}
      </Modal>
      <Modal
        title="保存会话摘要"
        open={summaryRange !== null}
        confirmLoading={savingSummary}
        okText="保存摘要"
        cancelText="取消"
        okButtonProps={{ disabled: !summaryText.trim() }}
        onCancel={() => setSummaryRange(null)}
        onOk={async () => {
          if (!sessionId || summaryRange === null || savingSummary) return;
          setSavingSummary(true);
          setSummaryError(undefined);
          try {
            await compactSessionContext(sessionId, { throughSeq: summaryRange, summaryText });
            setSummaryRange(null);
            setSummaryText('');
            await session.refresh();
          } catch {
            setSummaryError('摘要未保存，请确认任务已结束并重试。');
          } finally {
            setSavingSummary(false);
          }
        }}
      >
        <p>
          后续任务会使用这份摘要理解此前的对话。原始消息仍保留；拥有完整历史访问权限的参与方可查看摘要。
        </p>
        <Input.TextArea
          aria-label="会话摘要"
          value={summaryText}
          maxLength={20000}
          rows={8}
          onChange={(event) => setSummaryText(event.target.value)}
        />
        {summaryError ? <p role="alert">{summaryError}</p> : null}
      </Modal>
    </DocumentCollaborationSync>
  );
}
