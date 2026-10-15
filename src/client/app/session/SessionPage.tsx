import { approvedTabCloses } from '../workspace/workspaceTabActions';
import { Button as ControlButton } from '@keeco/components/basic/Controls';
import { sessionPluginSelectionSchema } from '@keeco/contracts';
import { readContinuationSummary } from './sessionContinuation';
import { highlightSourcePath } from './HighlightsList';
import { useSessionOptimizations } from './useSessionOptimizations';
import { SessionOptimizationCards } from './SessionOptimizationCards';
import { PersonalCompanionPanel } from './PersonalCompanionPanel';
import { OfficePreviewProvider, useOfficePreview } from '../../shared/agent/OfficePreview';
import { apiQuery } from '../../shared/api';
import type { FileEntry } from '../workspace/FileEntries';
import { FileOpenProvider, fileEntryKey, projectFileTabKey } from '../workspace/FileOpenContext';
import { ProjectFileEditor } from '../workspace/ProjectFileEditor';
import { ProjectGitWorkspace } from '../workspace/ProjectGitWorkspace';
import { useWorkspaceGuards } from '../workspace/useWorkspaceGuards';
import { FileEditingProvider } from '../../shared/agent/FileEditingState';
import { filePreviewPresentation } from '../workspace/FilePreviewContent';
import { FilePreviewTab } from '../workspace/FilePreviewTab';
import { SessionFilesPane } from './SessionFilesPane';
import { useDocumentSplit } from '../pages/useDocumentSplit';
import { DocumentCollaborationSync } from './DocumentCollaborationSync';
import { SessionDocumentPane } from './SessionDocumentPane';
import { SessionTabs, SessionTabStart, SessionNewTabButton } from './SessionTabs';
import { useSessionTabs, documentTabKey, type SessionTab } from './useSessionTabs';
import '../pages/AgentDocumentLayout.css';
import { createPortal } from 'react-dom';
import { useDesktopWindow } from '@keeco/components/advanced/DesktopWindowContext';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Dropdown, Input, Modal } from '@keeco/components/basic';
import {
  Archive,
  Files,
  GitBranch,
  Bookmark,
  MoreHorizontal,
  PanelLeft,
  ListFilter,
  Target,
  Users
} from 'lucide-react';
import { useLocation, useNavigate, useOutletContext, useParams } from 'react-router-dom';
import { useAuth, useAuthChallenge } from '@keeco/shared/auth';
import { readAgentMentionNavigationState, type AgentLaunchSummary } from '../agentLaunchNavigation';
import { readSkillLaunchNavigationState } from '../skillLaunchNavigation';
import { ApiError } from '@keeco/shared/api';
import {
  answerSessionQuestions,
  archiveSession,
  restoreSession,
  decideRunApproval,
  compactSessionContext,
  createSessionDraft,
  forkSession,
  recoverSessionConversation
} from './sessionApi';
import SessionComposerAdapter from './SessionComposerAdapter';
import { CollaborationTitle } from '../pages/CollaborationTitle';
import SessionTimeline, { type BranchFrom } from './SessionTimeline';
import WorkflowSessionActions, { workflowExecutionOf } from './WorkflowSessionActions';
import InputQueue from './InputQueue';
import InteractionDock from '../genui/InteractionDock';
import { pendingApprovals } from '../genui/approvalPresentation';
import ArtifactPane from './ArtifactPane';
import { SessionChangesCard } from './SessionChangesCard';
import { SessionHighlightsCard } from './SessionHighlightsCard';
import { useSessionHighlightsCount } from './useSessionHighlightsCount';
import { useHighlightSelection } from './useHighlightSelection';
import {
  markSessionItemHighlight,
  revealHighlightSource,
  unmarkHighlight
} from './highlightsShared';
import type { HighlightView } from '@keeco/contracts';
import ParticipantPane from './ParticipantPane';
import GoalPane from './GoalPane';
import ForkPane from './ForkPane';
import { useSessionView } from './useSessionView';
import { useSessionCreators } from './useSessionCreators';
import { SessionCreationCards } from './SessionCreationCards';
import { useQueryClient } from '@tanstack/react-query';
import { queryKeys } from '@keeco/shared/hooks/queryKeys';
import { ProjectOverview } from './ProjectViews';
import { SessionProjectBreadcrumb } from './SessionProjectBreadcrumb';
import { SessionProjectDialog } from './SessionProjectMenu';
import {
  loadSessionDraftAgent,
  saveSessionDraftAgent,
  type SessionDraftScope
} from './sessionDraft';
import { artifactItems, openQuestions, orderedItems, queuedInputs } from './sessionReducer';
import type { SessionItemView } from './types';
import type { SessionLayoutContext } from './SessionLayout';

type Panel = 'artifacts' | 'participants' | 'goals' | 'fork';

export default function SessionPage({
  workspace = 'session'
}: {
  workspace?: 'session' | 'office';
}) {
  const { user } = useAuth();
  return (
    <OfficePreviewProvider key={`${user?.tenantId}:${user?.id}`}>
      <SessionPageContent workspace={workspace} />
    </OfficePreviewProvider>
  );
}

function SessionPageContent({ workspace }: { workspace: 'session' | 'office' }) {
  const [lifecycleModal, lifecycleModalHolder] = Modal.useModal();
  const { user, status: authStatus } = useAuth();
  const queryClient = useQueryClient();
  const [creatorPrefill, setCreatorPrefill] = useState<{
    sessionId: string;
    text: string;
    key: string;
    clearSkillSelections?: boolean;
    skillReference?: { skillId: string; revisionId: string; name: string };
  }>();
  const creatorUseSequence = useRef(0);
  const { requestLogin } = useAuthChallenge();
  const desktopWindow = useDesktopWindow();
  const { sessionId: routeSessionId } = useParams<{ sessionId: string }>();
  const navigate = useNavigate();
  const location = useLocation();
  const sessionId =
    workspace === 'office'
      ? new URLSearchParams(location.search).get('sessionId') || undefined
      : routeSessionId;
  const session = useSessionView(
    sessionId ?? null,
    workspace === 'office'
      ? {
          scope: 'office',
          onCreated: (id) => {
            const query = new URLSearchParams(location.search);
            query.set('sessionId', id);
            navigate(`/office?${query}`, { replace: true });
          }
        }
      : undefined
  );
  const [bottomRequest, setBottomRequest] = useState(0);
  const layout = useOutletContext<SessionLayoutContext | undefined>();
  const office = useOfficePreview();
  const projectId = !sessionId ? new URLSearchParams(location.search).get('project') : null;
  const draftScope: SessionDraftScope = sessionId
    ? `session:${sessionId}`
    : projectId
      ? `project:${projectId}`
      : 'new';
  const [draftGeneration, setDraftGeneration] = useState(0);
  const [readyProject, setReadyProject] = useState<string | null>(null);
  const projectAvailable = useCallback(
    (ready: boolean) => setReadyProject(ready ? projectId : null),
    [projectId]
  );
  const showStart = !sessionId && !projectId && Boolean(user) && !office.officePreviewOpen;

  const documentQuery = new URLSearchParams(location.search);
  const requestedDocumentId = documentQuery.get('documentId') || '';
  const requestedAttachmentId = documentQuery.get('attachmentId') || '';
  const documentScope =
    workspace === 'office'
      ? `${user?.tenantId}:${user?.id}:office`
      : requestedDocumentId || requestedAttachmentId
        ? `${user?.tenantId}:${user?.id}:document:${requestedDocumentId || requestedAttachmentId}`
        : `${user?.tenantId}:${user?.id}:session:${sessionId || (projectId ? 'project:' + projectId : 'new')}`;
  const { setOfficeCollaborationId } = office;

  const [documentOpenError, setDocumentOpenError] = useState('');
  const workingDocumentId = office.officeFile?.documentId || office.officeDocumentId;

  const launchState =
    location.state && typeof location.state === 'object'
      ? (location.state as { launchPrompt?: unknown })
      : {};
  const launchPrompt =
    typeof launchState.launchPrompt === 'string'
      ? launchState.launchPrompt
      : readContinuationSummary(location.hash);
  const launchPluginParse = sessionPluginSelectionSchema
    .array()
    .safeParse((location.state as { sessionPlugins?: unknown } | null)?.sessionPlugins);
  const launchPlugins = launchPluginParse.success ? launchPluginParse.data : undefined;
  const launchAgent = readAgentMentionNavigationState(location.state);
  const launchSkill = readSkillLaunchNavigationState(location.state);
  const [agentSelection, setAgentSelection] = useState<{
    locationKey: string;
    agent: AgentLaunchSummary | undefined;
  }>();
  const selectedAgent =
    agentSelection?.locationKey === location.key
      ? agentSelection.agent
      : (launchAgent ?? loadSessionDraftAgent(user?.id, draftScope));
  const workspaceScope =
    workspace === 'office'
      ? documentScope
      : sessionId
        ? `${user?.tenantId}:${user?.id}:session:${sessionId}`
        : documentScope;
  const tabs = useSessionTabs(
    workspaceScope + (session.state.connection === 'revoked' ? ':revoked' : ''),
    Boolean(user && session.state.connection !== 'revoked')
  );
  const initializedOffice = useRef('');
  useEffect(() => {
    if (workspace !== 'office' || !user || initializedOffice.current === workspaceScope) return;
    initializedOffice.current = workspaceScope;
    if (!tabs.tabs.length) tabs.newTab();
  }, [workspace, user, workspaceScope, tabs.tabs.length, tabs.newTab]);
  useEffect(() => {
    setOfficeCollaborationId(documentScope, { restorePreview: !tabs.restored });
  }, [setOfficeCollaborationId, documentScope, tabs.restored]);
  const restoredOfficeScope = useRef<string | undefined>(undefined);
  useEffect(() => {
    if (
      office.officeCollaborationKey !== documentScope ||
      restoredOfficeScope.current === documentScope
    )
      return;
    restoredOfficeScope.current = documentScope;
    if (!tabs.restored || session.state.connection === 'revoked') return;
    const selected = tabs.tabs.find((tab) => tab.key === tabs.active);
    if (selected?.kind === 'document') void office.openOfficePreview(selected.file);
    // Upgrade tabs saved by the former standalone Office host, preserving the
    // same file identity and account-owned editor/draft rather than reimporting.
    else if (selected?.kind === 'file' && filePreviewPresentation(selected.entry).office)
      void office.openOfficePreview({
        name: selected.entry.name,
        documentId: selected.entry.kind === 'document' ? selected.entry.id : undefined,
        attachmentId: selected.entry.kind === 'attachment' ? selected.entry.id : undefined
      });
  }, [
    documentScope,
    office.officeCollaborationKey,
    office.openOfficePreview,
    tabs.restored,
    tabs.tabs,
    tabs.active,
    session.state.connection
  ]);
  const { open: openTab, openTool, close: closeTab, hideIfActive } = tabs;
  const workspaceGuards = useWorkspaceGuards();
  const projectOpen = useMemo(
    () => ({
      openProjectFile: (id: string, path: string) =>
        openTab({
          key: projectFileTabKey(id, path),
          kind: 'project-file',
          projectId: id,
          path,
          title: path.split('/').at(-1) || path
        }),
      openGit: (id: string) =>
        openTab({ key: `git:${id}`, kind: 'git', projectId: id, title: '源代码管理' })
    }),
    [openTab]
  );
  const changesOpen = tabs.active === 'changes';
  const highlightsOpen = tabs.active === 'highlights';
  const setChangesOpen = useCallback(
    (open: boolean) => {
      if (open) openTool('changes');
      else hideIfActive('changes');
    },
    [openTool, hideIfActive]
  );
  const setHighlightsOpen = useCallback(
    (open: boolean) => {
      if (open) openTool('highlights');
      else hideIfActive('highlights');
    },
    [openTool, hideIfActive]
  );
  const activeDocumentTab = office.officeFile ? documentTabKey(office.officeFile) : undefined;
  useEffect(() => {
    if (office.officeCollaborationKey !== documentScope || !office.officeFile) return;
    if (office.officePreviewOpen && session.state.connection !== 'revoked') {
      openTab({
        key: documentTabKey(office.officeFile),
        kind: 'document',
        title: office.officeFile.name,
        file: office.officeFile
      });
    } else closeTab(documentTabKey(office.officeFile));
  }, [
    office.officePreviewOpen,
    office.officeFile,
    office.officeOpenRevision,
    office.officeCollaborationKey,
    documentScope,
    openTab,
    closeTab,
    session.state.connection
  ]);
  const openFileEntry = useCallback(
    (entry: FileEntry) => {
      if (entry.kind === 'folder' || session.state.connection === 'revoked') return false;
      if (filePreviewPresentation(entry).office)
        return office.openOfficePreview({
          name: entry.name,
          documentId: entry.kind === 'document' ? entry.id : undefined,
          attachmentId: entry.kind === 'attachment' ? entry.id : undefined
        });
      openTab({ key: fileEntryKey(entry), kind: 'file', title: entry.name, entry });
      return true;
    },
    [office.openOfficePreview, openTab, session.state.connection]
  );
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
        if (!controller.signal.aborted) openFileEntry(entry);
      })
      .catch(() => {
        if (!controller.signal.aborted)
          setDocumentOpenError('无法打开这份文档，请检查文件权限后重试。');
      });
    return () => controller.abort();
  }, [user?.id, user?.tenantId, requestedDocumentId, requestedAttachmentId, openFileEntry]);
  const selectTab = async (key: string) => {
    const tab = tabs.tabs.find((item) => item.key === key);
    if (tab?.kind === 'file' && filePreviewPresentation(tab.entry).office)
      return openFileEntry(tab.entry);
    if (tab?.kind === 'document' && (await office.openOfficePreview(tab.file)) === false)
      return false;
    tabs.select(key);
    return true;
  };
  const reopeningTab = useRef(false);
  const reopenClosedTab = async () => {
    const entry = tabs.lastClosed;
    if (!entry || reopeningTab.current) return;
    reopeningTab.current = true;
    try {
      if (
        entry.tab.kind === 'document' &&
        (await office.openOfficePreview(entry.tab.file)) === false
      )
        return;
      tabs.restoreClosed(entry);
    } finally {
      reopeningTab.current = false;
    }
  };
  const onWorkspaceKeyDown = (event: React.KeyboardEvent) => {
    if (
      (event.metaKey || event.ctrlKey) &&
      event.shiftKey &&
      event.key.toLowerCase() === 't' &&
      tabs.lastClosed
    ) {
      event.preventDefault();
      void reopenClosedTab();
    } else tabs.onKeyDown(event);
  };
  const closeSelectedTabs = async (keys: string[]) => {
    const approved = await approvedTabCloses(keys, async (key) => {
      if (!(await workspaceGuards.canClose(key))) return false;
      const closing = tabs.tabs.find((tab) => tab.key === key);
      return (
        closing?.kind !== 'document' ||
        (await office.canCloseOfficeDocument?.(closing.file)) !== false
      );
    });
    if (!approved.length) return false;
    const remaining = tabs.tabs.filter((tab) => !approved.includes(tab.key));
    const index = tabs.tabs.findIndex((tab) => tab.key === tabs.active);
    const next =
      tabs.tabs.slice(index + 1).find((tab) => !approved.includes(tab.key)) ?? remaining.at(-1);
    if (tabs.active && approved.includes(tabs.active) && next && !(await selectTab(next.key)))
      return false;
    if (
      activeDocumentTab &&
      approved.includes(activeDocumentTab) &&
      (tabs.active !== activeDocumentTab || next?.kind !== 'document')
    )
      office.closeOfficePreview();
    tabs.closeMany(approved);
    return approved.length === keys.length;
  };
  const closeSelectedTab = (key: string) => closeSelectedTabs([key]);
  const [highlightNotice, setHighlightNotice] = useState<
    { text: string; undoId?: string; key: number } | undefined
  >();
  const highlightNoticeSeq = useRef(0);
  const documentSplit = useDocumentSplit(Boolean(tabs.active) && !tabs.full, 'right', true, {
    ratio: tabs.ratio,
    onRatioChange: tabs.setRatio
  });
  const [artifactPrefill, setArtifactPrefill] = useState<{
    text: string;
    key: number;
    sessionId: string;
    resourceReference: { resourceId: string; versionRef: string };
  }>();
  const openArtifact = useCallback(
    (resourceId: string, versionRef: string) => {
      openTab({
        key: 'artifact:' + resourceId + ':' + versionRef,
        kind: 'artifact',
        title: '文件 · ' + versionRef,
        resourceId,
        versionRef
      });
    },
    [openTab]
  );
  const [archiveError, setArchiveError] = useState<string>();
  const [editingTitle, setEditingTitle] = useState(false);
  const [projectAction, setProjectAction] = useState<'choose' | 'remove'>();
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
  const [recoveryRequest, setRecoveryRequest] =
    useState<Parameters<typeof recoverSessionConversation>[1]>();
  const [recovering, setRecovering] = useState(false);
  const recoveryInFlight = useRef(false);
  const [recoveryError, setRecoveryError] = useState<string>();
  const [branching, setBranching] = useState<string>();
  const [branchError, setBranchError] = useState<string>();
  // A retry after a lost acknowledgement reuses the token, so it lands on the same fork.
  const branchIntent = useRef<{
    key: string;
    body: Parameters<typeof forkSession>[1];
  } | null>(null);
  useEffect(() => {
    setProjectAction(undefined);
    setHighlightNotice(undefined);
    setArchiveError(undefined);
    setEditingTitle(false);
    setTitleError(undefined);
    setSavingTitle(false);
    setChangingLifecycle(false);
    setArtifactPrefill(undefined);
    setSummaryRange(null);
    setSummaryText('');
    setSummaryError(undefined);
    setBranching(undefined);
    setBranchError(undefined);
    setRecoveryRequest(undefined);
    setRecoveryError(undefined);
    setRecovering(false);
  }, [sessionId]);
  const state = session.state;
  // Titles also change by agent or by another member; the history list follows.
  const shownTitle = useRef<{ id: string; title: string } | null>(null);
  const observedSessionId = state.session?.id;
  const observedTitle = state.session?.title;
  const observedProjectId = state.session?.projectId;
  const refreshSession = session.refresh;
  useEffect(() => {
    const changed = (event: Event) => {
      if ((event as CustomEvent<{ sessionId: string }>).detail?.sessionId === sessionId)
        void refreshSession();
    };
    window.addEventListener('keeco-session-project-changed', changed);
    window.addEventListener('keeco-session-metadata-changed', changed);
    return () => {
      window.removeEventListener('keeco-session-project-changed', changed);
      window.removeEventListener('keeco-session-metadata-changed', changed);
    };
  }, [sessionId, refreshSession]);
  const reportActiveSession = layout?.reportActiveSession;
  useEffect(() => {
    reportActiveSession?.(
      observedSessionId ? { id: observedSessionId, projectId: observedProjectId } : null
    );
    return () => reportActiveSession?.(null);
  }, [observedSessionId, observedProjectId, reportActiveSession]);
  const refreshHistory = layout?.refreshHistory;
  useEffect(() => {
    if (observedSessionId === undefined || observedTitle === undefined) return;
    const prior = shownTitle.current;
    shownTitle.current = { id: observedSessionId, title: observedTitle };
    if (prior?.id === observedSessionId && prior.title !== observedTitle) refreshHistory?.();
  }, [observedSessionId, observedTitle, refreshHistory]);
  const branch = async (from: BranchFrom) => {
    if (!sessionId || branching) return;
    const position = `${from.placement}:${from.inputSeq}`;
    const key = `${sessionId}:${position}`;
    setBranching(position);
    setBranchError(undefined);
    try {
      const body =
        branchIntent.current?.key === key
          ? branchIntent.current.body
          : {
              creationToken: (await createSessionDraft()).submissionToken,
              fromTurn: { inputSeq: from.inputSeq, placement: from.placement }
            };
      branchIntent.current = { key, body };
      const result = await forkSession(sessionId, body);
      branchIntent.current = null;
      if (activeSession.current !== sessionId) return;
      layout?.refreshHistory();
      navigate(
        `/session/${result.forkSessionId}`,
        from.placement === 'before' && from.text
          ? { state: { launchPrompt: from.text } }
          : undefined
      );
    } catch (cause) {
      const refused = cause instanceof ApiError && [400, 403, 404, 410].includes(cause.status);
      if (refused) branchIntent.current = null;
      if (activeSession.current === sessionId)
        setBranchError(
          refused && cause instanceof ApiError
            ? cause.message
            : from.placement === 'after'
              ? '分支创建结果待确认，请重试。'
              : '重新编辑未能开始，请重试。'
        );
    } finally {
      if (activeSession.current === sessionId) setBranching(undefined);
    }
  };
  const workflowExecutionId = workflowExecutionOf(state);
  const queue = useMemo(() => queuedInputs(state), [state]);
  const artifacts = useMemo(() => artifactItems(state), [state]);
  const questions = useMemo(() => openQuestions(state), [state]);
  const approvals = useMemo(() => pendingApprovals(orderedItems(state)), [state]);
  const creators = useSessionCreators({
    identity: user ? `${user.tenantId}:${user.id}` : null,
    sessionId,
    enabled:
      Boolean(user) && state.connection !== 'revoked' && (!sessionId || state.role === 'owner'),
    eventHead: state.eventHead,
    hasOtherInteraction: questions.length > 0 || approvals.length > 0
  });
  const optimizers = useSessionOptimizations({
    identity: user ? `${user.tenantId}:${user.id}` : null,
    sessionId,
    enabled:
      Boolean(user) && state.connection !== 'revoked' && (!sessionId || state.role === 'owner'),
    eventHead: state.eventHead,
    hasOtherInteraction: questions.length > 0 || approvals.length > 0
  });

  const canViewAuthoring =
    Boolean(user) && state.connection !== 'revoked' && state.role === 'owner';
  const hasAuthoring =
    canViewAuthoring && (creators.creations.length > 0 || optimizers.jobs.length > 0);
  const outputKeys = JSON.stringify([
    ...new Set(
      artifacts.map(
        (item) => (item.payload as { resourceId?: string } | null)?.resourceId ?? item.itemId
      )
    ),
    ...(canViewAuthoring
      ? creators.creations.flatMap((job) => [
          `creation:${job.id}`,
          ...(job.confirmation ? [`creation-confirmation:${job.confirmation.id}`] : [])
        ])
      : []),
    ...(canViewAuthoring
      ? optimizers.jobs.flatMap((job) => [
          `optimization:${job.id}`,
          ...(job.review ? [`optimization-review:${job.review.id}`] : [])
        ])
      : [])
  ]);
  const seenOutputs = useRef<{ scope: string; keys: Set<string> }>({ scope: '', keys: new Set() });
  useEffect(() => {
    const keys = new Set<string>(JSON.parse(outputKeys));
    const previous = seenOutputs.current;
    if (
      keys.size &&
      (previous.scope !== documentScope || [...keys].some((key) => !previous.keys.has(key)))
    ) {
      setChangesOpen(true);
    }
    seenOutputs.current = { scope: documentScope, keys };
  }, [documentScope, outputKeys]);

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
  const answer = async (answers: { item: SessionItemView; answer: string }[]) => {
    const payload = answers.map(({ item, answer }) => ({
      questionId: (item.payload as { questionId?: string } | null)?.questionId,
      answer
    }));
    if (!sessionId || payload.some((a) => !a.questionId))
      throw new Error('问题已失效，请刷新后重试。');
    await answerSessionQuestions(sessionId, payload as { questionId: string; answer: string }[]);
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
  const changePanel = (value: Panel) => openTool(value);
  // ---- highlights (收藏夹) -------------------------------------------------------------------
  const highlightsCount = useSessionHighlightsCount(sessionId ?? null);
  const canMarkHighlights = Boolean(sessionId) && Boolean(user) && state.connection !== 'revoked';
  useEffect(() => {
    if (!highlightNotice) return;
    const timer = window.setTimeout(() => setHighlightNotice(undefined), 6000);
    return () => window.clearTimeout(timer);
  }, [highlightNotice]);
  const markHighlight = useCallback(
    async (itemId: string, quote?: string) => {
      if (!sessionId) return;
      try {
        const view = await markSessionItemHighlight({ sessionId, itemId, quote });
        if (activeSession.current !== sessionId) return;
        setHighlightNotice({
          text: '已添加到收藏夹',
          undoId: view.id,
          key: ++highlightNoticeSeq.current
        });
      } catch (cause) {
        if (activeSession.current !== sessionId) return;
        setHighlightNotice({
          text:
            cause instanceof ApiError && cause.status === 400
              ? quote
                ? '无法精确标记所选文本，请重新选择。'
                : '这条消息暂时无法添加到收藏夹。'
              : '标记没有完成，请稍后重试。',
          key: ++highlightNoticeSeq.current
        });
      }
    },
    [sessionId]
  );
  const openHighlightSource = (view: HighlightView) => {
    if (!view.source.available) {
      setHighlightNotice({ text: '来源已不可用，无法打开。', key: ++highlightNoticeSeq.current });
      return;
    }
    if (view.source.sessionId && view.source.sessionId !== sessionId) {
      const path = highlightSourcePath(view);
      if (path) navigate(path);
      return;
    }
    if (view.source.kind === 'memory_record') {
      const path = highlightSourcePath(view);
      if (path) navigate(path);
      return;
    }
    if (view.source.kind === 'tool_approval') {
      setHighlightsOpen(false);
      return;
    }
    if (view.source.kind === 'artifact_version') {
      const resourceId = view.source.locator?.resourceId;
      const versionRef = view.source.locator?.versionRef;
      if (resourceId && versionRef) {
        openArtifact(resourceId, versionRef);
        setHighlightsOpen(false);
      }
      return;
    }
    if (view.source.kind === 'session_item') {
      setHighlightsOpen(false);
      const path = highlightSourcePath(view);
      if (path) navigate(path);
      const itemId = view.source.locator?.itemId ?? view.source.id;
      if (!revealHighlightSource(itemId)) {
        setHighlightNotice({
          text: '这条内容当前不在时间线中，可加载更早的消息后再试。',
          key: ++highlightNoticeSeq.current
        });
      }
    }
  };
  const sourceJumpDone = useRef('');
  useEffect(() => {
    const query = new URLSearchParams(location.search);
    const itemId = query.get('highlightItem');
    const resourceId = query.get('highlightResource'),
      versionRef = query.get('highlightVersion');
    const key = sessionId + location.search;
    if (sourceJumpDone.current === key || !state.session) return;
    if (resourceId && versionRef) {
      openArtifact(resourceId, versionRef);
      sourceJumpDone.current = key;
      return;
    }
    if (!itemId) return;
    const timer = window.setTimeout(() => {
      if (revealHighlightSource(itemId)) {
        sourceJumpDone.current = key;
        return;
      }
      if (session.hasOlder && !session.loadingOlder) void session.loadOlder();
      else if (!session.hasOlder) {
        sourceJumpDone.current = key;
        setHighlightNotice({ text: '来源当前不可见或已删除。', key: ++highlightNoticeSeq.current });
      }
    }, 100);
    return () => window.clearTimeout(timer);
  }, [
    sessionId,
    location.search,
    state.items,
    state.session,
    session.hasOlder,
    session.loadingOlder,
    session.loadOlder
  ]);
  const selectionBar = useHighlightSelection(
    canMarkHighlights && state.session?.lifecycle !== 'archived',
    (itemId, quote) => void markHighlight(itemId, quote)
  );
  const referenceArtifact = (resourceReference: { resourceId: string; versionRef: string }) => {
    if (!sessionId) return;
    setCreatorPrefill(undefined);
    setArtifactPrefill((prior) => ({
      text: '继续修改这份文件：',
      key: (prior?.key ?? 0) + 1,
      sessionId,
      resourceReference
    }));
    tabs.hide();
  };
  const renderTab = (tab: SessionTab, actionsContainer: HTMLElement | null) => {
    if (state.connection === 'revoked') return <p className="sess-muted">会话访问权限已失效</p>;
    if (tab.kind === 'project-file')
      return (
        <ProjectFileEditor
          projectId={tab.projectId}
          path={tab.path}
          tabKey={tab.key}
          actionsContainer={actionsContainer}
          registerGuard={workspaceGuards.register}
        />
      );
    if (tab.kind === 'git')
      return <ProjectGitWorkspace projectId={tab.projectId} actionsContainer={actionsContainer} />;
    if (tab.kind === 'start')
      return (
        <SessionTabStart
          office={Boolean(user)}
          hasSession={Boolean(sessionId)}
          personalCompanion={state.session?.personalCompanion}
          onOpen={openTool}
        />
      );
    if (tab.kind === 'changes')
      return (
        <SessionChangesCard
          hidden={!changesOpen}
          artifacts={artifacts}
          onOpenWorkingFile={() => {}}
          onClose={() => setChangesOpen(false)}
          onOpen={(resourceId, versionRef) => {
            openArtifact(resourceId, versionRef);
            setChangesOpen(false);
          }}
        >
          {hasAuthoring ? (
            <div className="sess-changes-authoring">
              <SessionOptimizationCards {...optimizers} />
              <SessionCreationCards
                creations={creators.creations}
                busyId={creators.busyId}
                error={creators.error}
                readOnly={state.session?.lifecycle !== 'open' || state.role !== 'owner'}
                onDecision={creators.onDecision}
                onPrepare={creators.onPrepare}
                onCancel={creators.onCancel}
                onResume={creators.onResume}
                cancelBusyId={creators.cancelBusyId}
                onUse={(artifact) => {
                  if (!sessionId || !artifact.publication) return;
                  const agent =
                    artifact.kind === 'agent'
                      ? {
                          id: artifact.entityId,
                          name: artifact.name,
                          subtitle: artifact.summary
                        }
                      : undefined;
                  saveSessionDraftAgent(user?.id, draftScope, agent);
                  setAgentSelection({ locationKey: location.key, agent });
                  void queryClient.invalidateQueries({ queryKey: queryKeys.selfSkills.skills });
                  setChangesOpen(false);
                  setArtifactPrefill(undefined);
                  setCreatorPrefill({
                    sessionId,
                    text: '',
                    key: `creator-use-${++creatorUseSequence.current}`,
                    clearSkillSelections: artifact.kind === 'agent',
                    ...(artifact.kind === 'skill'
                      ? {
                          skillReference: {
                            skillId: artifact.entityId,
                            revisionId: artifact.publication.revisionId,
                            name: artifact.name
                          }
                        }
                      : {})
                  });
                }}
              />
            </div>
          ) : null}
        </SessionChangesCard>
      );
    if (tab.kind === 'highlights' && sessionId)
      return (
        <SessionHighlightsCard
          sessionId={sessionId}
          onClose={tabs.hide}
          onOpenSource={openHighlightSource}
        />
      );
    if (tab.kind === 'file')
      return (
        <FilePreviewTab
          actionsContainer={actionsContainer}
          entry={tab.entry}
          onClose={() => closeSelectedTab(tab.key)}
        />
      );
    if (tab.kind === 'artifacts')
      return (
        <SessionFilesPane projectId={state.session?.projectId ?? projectId ?? undefined}>
          <ArtifactPane
            artifacts={artifacts}
            browseOnly
            onOpen={openArtifact}
            onReference={referenceArtifact}
          />
        </SessionFilesPane>
      );
    if (tab.kind === 'artifact')
      return (
        <ArtifactPane
          artifacts={artifacts}
          focus={
            tab.kind === 'artifact'
              ? { resourceId: tab.resourceId, versionRef: tab.versionRef, key: 0 }
              : undefined
          }
          actionsContainer={actionsContainer}
          onTitle={(title) => tabs.rename(tab.key, title)}
          onBrowse={() => openTool('artifacts')}
          onOpen={openArtifact}
          onReference={referenceArtifact}
        />
      );
    if (tab.kind === 'goals' && sessionId)
      return (
        <div className="sess-side-content">
          <GoalPane
            sessionId={sessionId}
            role={state.role}
            revision={state.eventHead}
            paused={state.session?.dispatchPaused ?? false}
          />
        </div>
      );
    if (tab.kind === 'participants' && sessionId && !state.session?.personalCompanion)
      return (
        <div className="sess-side-content">
          <ParticipantPane
            sessionId={sessionId}
            role={state.role}
            policyRevision={state.policyRevision}
          />
        </div>
      );
    if (tab.kind === 'fork' && sessionId)
      return (
        <div className="sess-side-content">
          <ForkPane
            sessionId={sessionId}
            throughSeq={state.eventHead}
            onCreated={(id) => navigate('/session/' + id)}
            onOpen={(id) => navigate('/session/' + id)}
            role={state.role}
          />
        </div>
      );
    return null;
  };
  const header = (
    <header className="sess-header" onKeyDown={onWorkspaceKeyDown}>
      {layout && !layout.historyOpen ? (
        <ControlButton
          htmlType="button"
          className="sess-icon-button"
          aria-label="展开会话历史"
          onClick={layout.toggleHistory}
        >
          <PanelLeft size={17} />
        </ControlButton>
      ) : null}
      <div className="sess-header-main">
        {state.session?.projectId ? (
          <SessionProjectBreadcrumb
            key={state.session.projectId}
            projectId={state.session.projectId}
            sessionId={state.session.id}
          >
            <CollaborationTitle
              key={state.session.id}
              title={state.session.title.trim() || '新的会话'}
            />
          </SessionProjectBreadcrumb>
        ) : state.session || sessionId ? (
          <h1 title={state.session?.title}>
            <CollaborationTitle
              key={state.session?.id ?? sessionId}
              title={state.session ? state.session.title.trim() || '新的会话' : '新的会话'}
            />
          </h1>
        ) : null}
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
        <SessionNewTabButton
          onNew={tabs.newTab}
          onReopen={tabs.lastClosed ? () => void reopenClosedTab() : undefined}
        />
        {!tabs.active && tabs.tabs.length ? (
          <ControlButton
            htmlType="button"
            className="sess-icon-button"
            aria-label="恢复标签页"
            title="恢复标签页"
            onClick={() => selectTab(tabs.tabs[tabs.tabs.length - 1]!.key)}
          >
            <Files size={18} />
          </ControlButton>
        ) : null}
        {sessionId ? (
          <ControlButton
            htmlType="button"
            className="sess-icon-button sess-hl-toggle"
            aria-label={highlightsOpen ? '收起收藏夹' : '查看收藏夹'}
            title="收藏夹"
            aria-expanded={highlightsOpen}
            aria-controls="session-highlights"
            onClick={() => {
              setHighlightsOpen(!highlightsOpen);
            }}
          >
            <Bookmark size={18} />
            {highlightsCount ? <span className="sess-hl-badge">{highlightsCount}</span> : null}
          </ControlButton>
        ) : null}
        {artifacts.length || office.officeFile || hasAuthoring ? (
          <ControlButton
            htmlType="button"
            className="sess-icon-button"
            aria-label="切换产物与变更"
            title="产物与变更"
            aria-expanded={changesOpen}
            aria-controls="session-file-changes"
            onClick={() => {
              setChangesOpen(!changesOpen);
            }}
          >
            <ListFilter size={18} />
          </ControlButton>
        ) : null}
        {state.session?.dispatchPaused ? (
          <ControlButton
            htmlType="button"
            className="sess-toolbar-button"
            onClick={() => void session.resume()}
          >
            继续
          </ControlButton>
        ) : null}
        {waiting && !state.session?.dispatchPaused ? (
          <ControlButton
            htmlType="button"
            className="sess-toolbar-button"
            onClick={() => void session.stop()}
          >
            停止等待
          </ControlButton>
        ) : null}
        {sessionId ? (
          <Dropdown
            trigger={['click']}
            placement="bottomRight"
            menu={{
              items: [
                { key: 'artifacts', label: '浏览文件', icon: <Files size={15} /> },
                { key: 'goals', label: '目标与续行', icon: <Target size={15} /> },
                { key: 'fork', label: '建立分支', icon: <GitBranch size={15} /> },
                { key: 'participants', label: '参与与权限', icon: <Users size={15} /> },
                ...(state.role === 'owner'
                  ? [
                      { key: 'rename', label: '重命名会话' },
                      ...(state.session && state.connection !== 'revoked'
                        ? [
                            {
                              key: 'choose-project',
                              label: state.session.projectId ? '移动到其他项目' : '添加到项目',
                              disabled: !!state.liveRun || queue.length > 0 || session.submitting
                            },
                            ...(state.session.projectId
                              ? [
                                  {
                                    key: 'remove-project',
                                    label: '移出项目',
                                    disabled:
                                      !!state.liveRun || queue.length > 0 || session.submitting
                                  }
                                ]
                              : [])
                          ]
                        : []),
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
                        danger: state.session?.lifecycle !== 'archived',
                        disabled: changingLifecycle,
                        icon: <Archive size={15} />
                      }
                    ]
                  : [])
              ].filter(
                (item) =>
                  !state.session?.personalCompanion ||
                  ![
                    'archive',
                    'rename',
                    'participants',
                    'choose-project',
                    'remove-project'
                  ].includes(item.key ?? '')
              ),
              onClick: ({ key }) => {
                if (key === 'archive') {
                  if (state.session?.lifecycle === 'archived') void changeLifecycle();
                  else
                    lifecycleModal.confirm({
                      title: '归档当前会话？',
                      content: '归档后将锁定输入，已有会话内容保留，可从历史记录中恢复。',
                      okText: '归档会话',
                      cancelText: '取消',
                      okButtonProps: { danger: true },
                      onOk: changeLifecycle
                    });
                } else if (key === 'choose-project') setProjectAction('choose');
                else if (key === 'remove-project') setProjectAction('remove');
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
            <ControlButton htmlType="button" className="sess-icon-button" aria-label="会话操作">
              <MoreHorizontal size={18} />
            </ControlButton>
          </Dropdown>
        ) : null}
      </div>
    </header>
  );
  return (
    <FileEditingProvider draftScope={user ? workspaceScope : undefined}>
      {lifecycleModalHolder}
      <FileOpenProvider openFile={openFileEntry} project={projectOpen}>
        <DocumentCollaborationSync documentId={workingDocumentId}>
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
          <div className="sess-content">
            <div className="sess-content-layout">
              <section
                ref={documentSplit.ref}
                className="sess-collaboration"
                onKeyDown={onWorkspaceKeyDown}
                style={documentSplit.style}
                data-document-layout={documentSplit.mode}
                data-document-side="right"
                data-full={tabs.full}
                aria-label="对话与协作"
              >
                <div className="sess-workspace agent-document-conversation">
                  <div className="sess-conversation" data-start={showStart || undefined}>
                    {state.session?.personalCompanion && sessionId ? (
                      <PersonalCompanionPanel key={sessionId} sessionId={sessionId} />
                    ) : null}
                    {!user ? (
                      <div className="sess-load-state" role="status">
                        <p>
                          {authStatus === 'loading' ? '正在验证登录状态…' : '登录后继续查看会话。'}
                        </p>
                        {authStatus !== 'loading' ? (
                          <ControlButton
                            htmlType="button"
                            className="sess-chip-button"
                            onClick={() => requestLogin('manual')}
                          >
                            登录 KeeCo
                          </ControlButton>
                        ) : null}
                      </div>
                    ) : state.status === 'error' ? (
                      <div className="sess-load-state" role="alert">
                        <p>{state.error ?? '会话读取失败'}</p>
                        <ControlButton
                          htmlType="button"
                          className="sess-chip-button"
                          onClick={() => void session.refresh()}
                        >
                          重新加载
                        </ControlButton>
                      </div>
                    ) : projectId ? (
                      <ProjectOverview
                        key={projectId}
                        projectId={projectId}
                        onAvailability={projectAvailable}
                      />
                    ) : showStart ? null : (
                      <SessionTimeline
                        sessionKey={sessionId ?? 'new'}
                        bottomRequest={bottomRequest}
                        state={state}
                        draft={!sessionId}
                        inheritedMessages={session.inheritedMessages}
                        showForkOrigin={session.showForkOrigin}
                        hasOlder={session.hasOlder}
                        loadingOlder={session.loadingOlder}
                        onLoadOlder={session.loadOlder}
                        onSurfaceApplied={() => void session.refresh()}
                        onOpenArtifact={(resourceId, versionRef) => {
                          openArtifact(resourceId, versionRef);
                        }}
                        onBranch={
                          user && state.connection !== 'revoked'
                            ? (from) => void branch(from)
                            : undefined
                        }
                        branching={branching}
                        onRestore={
                          user &&
                          state.role === 'owner' &&
                          state.session?.lifecycle === 'open' &&
                          state.connection !== 'revoked'
                            ? (inputSeq) => {
                                if (!state.session) return;
                                setRecoveryError(undefined);
                                setRecoveryRequest({
                                  inputSeq,
                                  expectedRevision: state.session.revision,
                                  expectedControlRevision: state.session.controlRevision,
                                  expectedPolicyRevision: state.session.policyRevision,
                                  expectedEventHead: state.eventHead
                                });
                              }
                            : undefined
                        }
                        restoring={recovering ? recoveryRequest?.inputSeq : undefined}
                        restoreDisabled={!!state.liveRun || queuedInputs(state).length > 0}
                        onOpenSession={(id) => navigate(`/session/${id}`)}
                        onMarkHighlight={
                          canMarkHighlights && state.session?.lifecycle !== 'archived'
                            ? (item) => markHighlight(item.itemId)
                            : undefined
                        }
                      >
                        {user &&
                        sessionId &&
                        workflowExecutionId &&
                        state.connection !== 'revoked' ? (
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
                      {projectAction &&
                      state.session &&
                      state.role === 'owner' &&
                      state.connection !== 'revoked' ? (
                        <SessionProjectDialog
                          key={state.session.id}
                          session={state.session}
                          remove={projectAction === 'remove'}
                          onClose={() => setProjectAction(undefined)}
                          onChanged={() => {
                            void session.refresh();
                            layout?.refreshHistory();
                          }}
                        />
                      ) : null}
                      <InputQueue
                        queued={queue}
                        onWithdraw={session.withdraw}
                        onEdit={session.editQueued}
                      />
                      {session.controlError || archiveError || branchError ? (
                        <p className="sess-notice" role="alert">
                          {session.controlError ?? archiveError ?? branchError}
                        </p>
                      ) : null}
                    </div>
                    <SessionComposerAdapter
                      commands={creators.commands}
                      onCreatorHumanInput={async (text) =>
                        (await optimizers.onHumanInput(text)) || creators.onHumanInput(text)
                      }
                      key={`${sessionId ?? projectId ?? 'new'}:${state.session?.recovery?.id ?? 'current'}:${draftGeneration}`}
                      scope={
                        sessionId
                          ? `session:${sessionId}`
                          : projectId
                            ? `project:${projectId}`
                            : 'new'
                      }
                      session={session}
                      onNavigationGuard={layout?.setDraftNavigationGuard}
                      onSubmitted={() => setBottomRequest((request) => request + 1)}
                      showStart={showStart}
                      focusRequest={
                        projectId && new URLSearchParams(location.search).get('compose') === '1'
                          ? location.key
                          : undefined
                      }
                      agentId={selectedAgent?.id}
                      agentName={selectedAgent?.name}
                      projectContext={
                        !sessionId
                          ? {
                              projectId,
                              onChange: (next) =>
                                navigate(
                                  next ? '/session?project=' + encodeURIComponent(next) : '/session'
                                ),
                              onRestore: () => {
                                setAgentSelection(undefined);
                                setDraftGeneration((value) => value + 1);
                              }
                            }
                          : undefined
                      }
                      onAgentChange={(agent) => {
                        saveSessionDraftAgent(user?.id, draftScope, agent);
                        setAgentSelection({ locationKey: location.key, agent });
                      }}
                      prefill={
                        creatorPrefill && creatorPrefill.sessionId === sessionId
                          ? creatorPrefill
                          : artifactPrefill && artifactPrefill.sessionId === sessionId
                            ? artifactPrefill
                            : launchSkill
                              ? { text: '', key: location.key, skillReference: launchSkill }
                              : launchPrompt
                                ? { text: launchPrompt, key: location.key, plugins: launchPlugins }
                                : undefined
                      }
                      locked={
                        (!!projectId && readyProject !== projectId) ||
                        recovering ||
                        state.session?.lifecycle === 'archived' ||
                        state.connection === 'revoked'
                      }
                      attachedTop={
                        user &&
                        state.connection !== 'revoked' &&
                        (questions.length || approvals.length) ? (
                          <InteractionDock
                            questions={questions}
                            approvals={approvals}
                            onAnswer={answer}
                            onDecideApproval={(request, decision) =>
                              decideApproval(
                                request.runId,
                                request.callId,
                                request.requestDigest,
                                decision
                              )
                            }
                          />
                        ) : null
                      }
                    />
                  </div>
                </div>
                <SessionTabs
                  tabs={tabs.tabs}
                  active={tabs.active}
                  full={tabs.full}
                  resize={documentSplit.resize}
                  onSelect={selectTab}
                  onReorder={tabs.reorder}
                  onReopen={tabs.lastClosed ? () => void reopenClosedTab() : undefined}
                  onNew={tabs.newTab}
                  onHide={tabs.hide}
                  onToggleFull={tabs.toggleFull}
                  onClose={closeSelectedTab}
                  onCloseMany={closeSelectedTabs}
                  onOpen={() => openTool('artifacts')}
                  renderTab={renderTab}
                  documentTabKey={activeDocumentTab}
                  documentPane={(actionsContainer) => (
                    <SessionDocumentPane
                      files={tabs.tabs.flatMap((tab) =>
                        tab.kind === 'document' ? [tab.file] : []
                      )}
                      canLeaveWorkspace={workspaceGuards.canLeave}
                      actionsContainer={actionsContainer}
                      editable={
                        state.session?.lifecycle !== 'archived' &&
                        state.connection !== 'revoked' &&
                        (!sessionId || ['owner', 'editor'].includes(state.role ?? ''))
                      }
                    />
                  )}
                />
              </section>
            </div>
          </div>
          <Modal
            title="回到此检查点？"
            open={!!recoveryRequest}
            okText="回到检查点"
            cancelText="取消"
            confirmLoading={recovering}
            closable={!recovering}
            mask={{ closable: !recovering }}
            keyboard={!recovering}
            cancelButtonProps={{ disabled: recovering }}
            onCancel={() => {
              if (!recovering) setRecoveryRequest(undefined);
            }}
            onOk={async () => {
              if (!sessionId || !recoveryRequest || recoveryInFlight.current) return;
              recoveryInFlight.current = true;
              setRecovering(true);
              setRecoveryError(undefined);
              try {
                await recoverSessionConversation(sessionId, recoveryRequest);
                if (activeSession.current !== sessionId) return;
                setRecoveryRequest(undefined);
                setArtifactPrefill(undefined);
                setAgentSelection({ locationKey: location.key, agent: undefined });
                await session.refresh();
                layout?.refreshHistory();
              } catch (error) {
                if (activeSession.current === sessionId) {
                  setRecoveryError(error instanceof Error ? error.message : '恢复未完成，请重试。');
                  await session.refresh();
                }
              } finally {
                recoveryInFlight.current = false;
                if (activeSession.current === sessionId) setRecovering(false);
              }
            }}
          >
            <p>
              将回到这条消息发送前，移除当前对话中的这条消息及后续内容，并将原消息、附件引用和运行模式恢复到输入框。当前未发送的草稿会被替换。
            </p>
            <p>本次仅恢复对话和输入。文件以及工具已经产生的影响不会撤销。</p>
            {recoveryError ? <p role="alert">{recoveryError}</p> : null}
          </Modal>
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
                shownTitle.current = { id: sessionId, title: titleDraft.trim() };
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
          {selectionBar}
          {highlightNotice ? (
            <div className="sess-hl-toast" role="status" key={highlightNotice.key}>
              <span>{highlightNotice.text}</span>
              {highlightNotice.undoId ? (
                <ControlButton
                  htmlType="button"
                  className="sess-hl-link"
                  onClick={() => {
                    const undoId = highlightNotice.undoId;
                    if (!undoId) return;
                    setHighlightNotice(undefined);
                    void unmarkHighlight(undoId).catch(() =>
                      setHighlightNotice({
                        text: '撤销没有完成，请稍后重试。',
                        key: ++highlightNoticeSeq.current
                      })
                    );
                  }}
                >
                  撤销
                </ControlButton>
              ) : null}
            </div>
          ) : null}
        </DocumentCollaborationSync>
      </FileOpenProvider>
    </FileEditingProvider>
  );
}
