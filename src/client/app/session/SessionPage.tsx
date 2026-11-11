import { AgentDraftSessionActions } from './AgentDraftSessionActions';
import { sessionTitle } from './sessionTitle';
import { useSessionConnectionRequests } from './useSessionConnectionRequests';
import { ContentState } from '@keeco/components/basic';
import { authSubjectId } from '@keeco/shared/auth/subject';
import {
  SessionAccessProvider,
  useSessionApi,
  useRemoteSession,
  remoteSessionKey
} from './SessionAccess';
import { localizedAssetField } from '@keeco/contracts';
import { interfaceCopy, useInterfaceLanguage } from '@keeco/shared/interfaceCopy';
import { NavigationMenuIcon } from '@keeco/components/basic/NavigationMenuIcon';
import { useTranslation } from 'react-i18next';

import { i18n } from '@keeco/shared/i18n';
import { RepositoryComparisonWorkspace } from '@keeco/plugins/builtin/projects/client/workspace/RepositoryComparisonWorkspace';
import {
  WorkspaceResourceView,
  WorkspaceResourceLaunchers
} from '../workspace/WorkspaceResourceContributions';
import { workspaceResourcePolicy } from '../workspace/workspaceResourceRegistry';
import {
  repositoryComparisonTab,
  repositoryComparisonFromSearch
} from '../workspace/repositoryComparisonTab';
import type { RepositoryComparisonReference } from '@keeco/contracts';
import { ProjectFileUpdates } from '@keeco/plugins/builtin/projects/client/workspace/ProjectFileUpdates';
import { RepositoryReviewWorkspace } from '@keeco/plugins/builtin/projects/client/workspace/RepositoryReviewWorkspace';
import { repositoryReviewTab, repositoryReviewFromSearch } from '../workspace/repositoryReviewTab';
import type { RepositoryReviewReference } from '@keeco/contracts';
import {
  WhiteboardDialog,
  WhiteboardSurface,
  useWhiteboardCommands
} from '@keeco/plugins/builtin/whiteboard/client';
import { FileNavigationRail } from '@keeco/components/advanced/fileExplorer/FileNavigationRail';
import { useUnifiedMeeting } from './useUnifiedMeeting';
import {
  meetingWorkspacePane,
  useMeetingSessionContribution
} from '@keeco/plugins/builtin/meeting/client';
import { composeSessionUI } from '@keeco/shared/pluginUI/session';
import { PluginWorkspaceSurface } from '@keeco/shared/pluginUI/workspace';
import {
  MeetingAgendaHandoff,
  useMeetingAgendaProject
} from '@keeco/plugins/builtin/meeting-agenda/client';
import { VoiceInputSettings } from '@keeco/plugins/builtin/speech/client/VoiceInputSettings';
import McpInputRequests from '../genui/McpInputRequests';
import {
  sessionLaunchContext,
  hasConsumedSessionLaunch,
  consumeSessionLaunch
} from './sessionLaunchContext';
import { useOpenSessionArtifact } from './useOpenSessionArtifact';
import { useGeneratedOfficeNotice } from './useGeneratedOfficeNotice';
import { useSessionProgressNotices } from './useSessionProgressNotices';
import { SessionProgressCard } from './SessionProgressCard';
import { approvedTabCloses } from '../workspace/workspaceTabActions';
import { Button as ControlButton } from '@keeco/components/basic/Controls';
import { sessionPluginSelectionSchema } from '@keeco/contracts';
import { readContinuationSummary } from './sessionContinuation';
import { useSessionOptimizations } from './useSessionOptimizations';
import { SessionOptimizationCards } from './SessionOptimizationCards';
import { PersonalCompanionPanel } from './PersonalCompanionPanel';
import {
  OfficePreviewProvider,
  useOfficePreview
} from '@keeco/plugins/builtin/office/client/OfficePreview';
import { OpenOfficeFromNavigation } from '@keeco/plugins/builtin/office/client/openOfficeFromNavigation';
import {
  consumeWorkspaceDocumentLink,
  consumedWorkspaceDocumentLink
} from '../workspace/workspaceDocumentLink';
import { apiQuery } from '../../shared/api';
import type { FileEntry } from '../workspace/FileEntries';
import {
  FileOpenProvider,
  fileEntryKey,
  projectFileTabKey
} from '../../shared/pluginUI/fileNavigation';
import { ProjectFileEditor } from '@keeco/plugins/builtin/projects/client/workspace/ProjectFileEditor';
import { ProjectGitWorkspace } from '@keeco/plugins/builtin/projects/client/workspace/ProjectGitWorkspace';
import { ProjectEnvironment } from '@keeco/plugins/builtin/projects/client/workspace/ProjectEnvironment';
import { useWorkspaceGuards } from '../workspace/useWorkspaceGuards';
import { FileEditingProvider } from '@keeco/plugins/builtin/office/client/FileEditingState';
import { filePreviewPresentation } from '../workspace/FilePreviewContent';
import { FilePreviewTab } from '../workspace/FilePreviewTab';
import { OpenDocumentDialog } from '../workspace/OpenDocumentDialog';
import { useDocumentSplit } from '../pages/useDocumentSplit';
import { DocumentCollaborationSync } from './DocumentCollaborationSync';
import { SessionDocumentPane } from './SessionDocumentPane';
import { SessionTabs, SessionTabStart } from './SessionTabs';
import { InteractionView } from './InteractionView';
import { useInteractionTabs } from './useInteractionTabs';
import { useBusinessWorkflowTabs } from './useBusinessWorkflowTabs';
import { InteractionResourcesPane } from './InteractionResourcesPane';
import { useSessionTabs, documentTabKey, type SessionTab } from './useSessionTabs';
import { SessionViewSwitch } from './SessionViewSwitch';
import { useCompactViewport } from '../../shared/hooks/useCompactViewport';
import '../pages/AgentDocumentLayout.css';
import { createPortal } from 'react-dom';
import { useDesktopWindow } from '@keeco/components/advanced/DesktopWindowContext';
import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Dropdown, Input, Modal, ProductStatus } from '@keeco/components/basic';
import {
  Archive,
  ChevronLeft,
  Files,
  FolderInput,
  FolderMinus,
  Pencil,
  Split,
  MoreHorizontal,
  PanelLeft,
  PanelRightOpen,
  ListFilter,
  Target,
  Users
} from 'lucide-react';
import { useLocation, useNavigate, useOutletContext, useParams } from 'react-router-dom';
import { useAuth } from '@keeco/shared/auth';
import { useAuthChallenge } from '@keeco/shared/auth/authChallengeContext';
import { readAgentMentionNavigationState, type AgentLaunchSummary } from '../agentLaunchNavigation';
import { getProject } from '@keeco/plugins/builtin/projects/client/projectApi';
import {
  ProjectFilesNavigation,
  ProjectFilesHome
} from '@keeco/plugins/builtin/projects/client/workspace/ProjectFilesNavigation';
import { ProjectReferencePreview } from '@keeco/plugins/builtin/projects/client/workspace/ProjectReferencePreview';
import { projectReferenceKey } from '@keeco/plugins/builtin/projects/client/workspace/useProjectReferences';
import { nativeAgentNames } from '../permissions/nativeAgentCatalog';
import { externalAgentProfile } from '../../shared/assets/logos/coding-agents';
import { NativeAgentBadge } from '../permissions/NativeAgentBadge';
import { readSkillLaunchSelectionsState } from '../skillLaunchNavigation';
import { ApiError } from '@keeco/shared/api';

import SessionComposerAdapter from './SessionComposerAdapter';
import { CollaborationTitle } from '../pages/CollaborationTitle';
import SessionTimeline, { type BranchFrom } from './SessionTimeline';
import WorkflowSessionActions, { workflowExecutionOf } from './WorkflowSessionActions';
import InputQueue from './InputQueue';
import InteractionDock from '../genui/InteractionDock';
import { pendingApprovals } from '../genui/approvalPresentation';
import ArtifactPane from './ArtifactPane';
import { SessionChangesCard } from './SessionChangesCard';
import { revealHighlightSource } from './highlightsShared';
import ParticipantPane from './ParticipantPane';
import GoalPane from './GoalPane';
import ForkPane from './ForkPane';
import { useSessionView } from './useSessionView';
import { useSessionCreators } from './useSessionCreators';
import { AuthoringToolApprovals } from './AuthoringToolApprovals';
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
import {
  artifactItems,
  hasPendingSessionInput,
  inputQueuePresentation,
  openQuestions,
  orderedItems,
  queuedInputs
} from './sessionReducer';
import type { SessionItemView, SessionTargetAnnotationMark } from './types';
import { useSharedSessionLayout, type SessionLayoutContext } from './SessionLayout';

type Panel = 'participants' | 'goals' | 'fork';

export default function SessionPage() {
  const interfaceLanguage = useInterfaceLanguage();
  void interfaceLanguage;
  const { user } = useAuth();
  return (
    <OfficePreviewProvider key={`${user?.tenantId}:${user?.id}`}>
      <OpenOfficeFromNavigation />
      <SessionAccessProvider>
        <SessionPageContent />
      </SessionAccessProvider>
    </OfficePreviewProvider>
  );
}

function SessionPageContent() {
  const remoteSession = useRemoteSession();
  const sessionApi = useSessionApi();
  const {
    answerSessionQuestions,
    archiveSession,
    restoreSession,
    decideRunApproval,
    createSessionDraft,
    forkSession,
    recoverSessionConversation
  } = sessionApi;
  const interfaceLanguage = useInterfaceLanguage();
  void interfaceLanguage;
  useTranslation();
  const [lifecycleModal, lifecycleModalHolder] = Modal.useModal();
  const { user, status: authStatus } = useAuth();
  const queryClient = useQueryClient();
  const [creatorPrefill, setCreatorPrefill] = useState<{
    sessionId: string;
    text: string;
    key: string;
    clearSkillSelections?: boolean;
    skillReference?: { skillId: string; revisionId: string; name: string };
    files?: File[];
    attachmentIds?: string[];
  }>();
  const creatorUseSequence = useRef(0);
  const { requestLogin } = useAuthChallenge();
  const desktopWindow = useDesktopWindow();
  const mobile = useCompactViewport();
  const { sessionId } = useParams<{ sessionId: string }>();
  const session = useSessionView(sessionId ?? null);
  const connectionRequests = useSessionConnectionRequests({
    sessionId,
    scopeKey: user ? `${user.tenantId}:${authSubjectId(user) ?? ''}` : undefined,
    enabled: !remoteSession && !!authSubjectId(user) && session.state.connection !== 'revoked',
    api: sessionApi
  });
  const [bottomRequest, setBottomRequest] = useState(0);
  const outletLayout = useOutletContext<SessionLayoutContext | undefined>();
  const sharedLayout = useSharedSessionLayout();
  const layout = outletLayout ?? sharedLayout;
  const navigate = useNavigate();
  const location = useLocation();
  const office = useOfficePreview();
  const projectId = !sessionId ? new URLSearchParams(location.search).get('project') : null;
  const agendaProject = useMeetingAgendaProject(projectId, authSubjectId(user));
  const draftScope: SessionDraftScope = sessionId
    ? `session:${remoteSession ? remoteSessionKey(remoteSession) : sessionId}`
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
  const requestedDocumentId = remoteSession ? '' : documentQuery.get('documentId') || '';
  const requestedAttachmentId = remoteSession ? '' : documentQuery.get('attachmentId') || '';
  const documentScope = sessionId
    ? `${user?.tenantId}:${user?.id}:session:${remoteSession ? remoteSessionKey(remoteSession) : sessionId}`
    : requestedDocumentId || requestedAttachmentId
      ? `${user?.tenantId}:${user?.id}:document:${requestedDocumentId || requestedAttachmentId}`
      : `${user?.tenantId}:${user?.id}:session:${sessionId || (projectId ? 'project:' + projectId : 'new')}`;
  const { setOfficeCollaborationId } = office;

  const [documentOpenError, setDocumentOpenError] = useState('');
  const workingDocumentId = office.officeFile?.documentId || office.officeDocumentId;

  const launchState = sessionLaunchContext(location.search, location.state);
  const launchPrompt =
    typeof launchState.launchPrompt === 'string'
      ? launchState.launchPrompt
      : readContinuationSummary(location.hash);
  const launchPluginParse = sessionPluginSelectionSchema
    .array()
    .safeParse((location.state as { sessionPlugins?: unknown } | null)?.sessionPlugins);
  const launchPlugins = launchPluginParse.success ? launchPluginParse.data : undefined;
  const launchAgent = useMemo(
    () => readAgentMentionNavigationState(sessionLaunchContext(location.search, location.state)),
    [location.search, location.state]
  );
  const launchAgentKey = `agent:${location.key}`;
  const launchSkills = readSkillLaunchSelectionsState(location.state);
  const [agentSelection, setAgentSelection] = useState<{
    locationKey: string;
    agent: AgentLaunchSummary | undefined;
  }>();
  const [nativeProject, setNativeProject] = useState<{
    id: string;
    subjectId: string | undefined;
    source: import('@keeco/contracts').NativeAgentSource | undefined;
  }>();
  useEffect(() => {
    let current = true;
    if (projectId)
      void getProject(projectId)
        .then(({ project }) => {
          if (current)
            setNativeProject({
              id: projectId,
              subjectId: authSubjectId(user),
              source: project.externalAgent
            });
        })
        .catch(() => {});
    return () => {
      current = false;
    };
  }, [projectId, authSubjectId(user)]);
  const nativeSource =
    session.state.session?.externalAgent ??
    (nativeProject?.id === projectId && nativeProject?.subjectId === authSubjectId(user)
      ? nativeProject?.source
      : undefined);
  const selectedAgent =
    agentSelection?.locationKey === location.key
      ? agentSelection.agent
      : nativeSource
        ? { id: `external:${nativeSource.provider}`, name: nativeAgentNames[nativeSource.provider] }
        : ((hasConsumedSessionLaunch(user?.id, draftScope, launchAgentKey)
            ? undefined
            : launchAgent) ?? loadSessionDraftAgent(user?.id, draftScope));
  useEffect(() => {
    if (
      !user?.id ||
      !launchAgent ||
      nativeSource ||
      hasConsumedSessionLaunch(user.id, draftScope, launchAgentKey)
    )
      return;
    if (saveSessionDraftAgent(user.id, draftScope, launchAgent))
      consumeSessionLaunch(user.id, draftScope, launchAgentKey);
    setAgentSelection({ locationKey: location.key, agent: launchAgent });
  }, [user?.id, launchAgent, nativeSource, draftScope, launchAgentKey, location.key]);
  const workspaceScope = sessionId
    ? `${user?.tenantId}:${user?.id}:session:${remoteSession ? remoteSessionKey(remoteSession) : sessionId}`
    : documentScope;
  const transfer = (
    location.state as { workspaceContinuation?: { from?: unknown; to?: unknown } } | null
  )?.workspaceContinuation;
  const continuation =
    user &&
    typeof transfer?.from === 'string' &&
    transfer.from.startsWith(`${user.tenantId}:${user.id}:`) &&
    transfer.to === workspaceScope
      ? { from: transfer.from, to: workspaceScope, key: location.key }
      : undefined;
  const tabs = useSessionTabs(
    workspaceScope + (session.state.connection === 'revoked' ? ':revoked' : ''),
    Boolean(!remoteSession && user && session.state.connection !== 'revoked'),
    continuation,
    false
  );
  const [drawing, setDrawing] = useState<{ scope: string; id?: string }>();
  const whiteboard = useWhiteboardCommands({
    enabled: Boolean(!remoteSession && user && session.state.connection !== 'revoked'),
    scope: workspaceScope,
    onOpen: (board) => setDrawing({ scope: workspaceScope, id: board?.id }),
    onError: setDocumentOpenError
  });
  const [drawingPrefill, setDrawingPrefill] = useState<{
    scope: string;
    text: string;
    files?: File[];
    attachmentIds?: string[];
    key: string;
  }>();
  useEffect(() => {
    setDrawing(undefined);
    setDrawingPrefill((previous) => (previous?.scope === workspaceScope ? previous : undefined));
  }, [workspaceScope]);
  const meeting = useUnifiedMeeting(
    remoteSession ? undefined : sessionId,
    remoteSession ? undefined : authSubjectId(user),
    new URLSearchParams(location.search).get('meeting') === '1',
    meetingWorkspacePane(tabs)
  );
  const meetingContribution = useMeetingSessionContribution(meeting, {
    scope: workspaceScope,
    compact: mobile,
    beforeControls:
      sessionId && authSubjectId(user) ? (
        <MeetingAgendaHandoff
          sessionId={sessionId}
          subjectId={authSubjectId(user)!}
          meeting={meeting}
        />
      ) : undefined,
    renderSpeechSettings: () => <VoiceInputSettings purpose="meeting" />
  });
  const contributionUI = composeSessionUI(remoteSession ? [] : [meetingContribution]);
  const openInteractionResource = useInteractionTabs({
    sessionId: sessionId ?? undefined,
    enabled: !remoteSession && session.state.connection !== 'revoked',
    isCurrent: tabs.isCurrent,
    open: tabs.open
  });
  useBusinessWorkflowTabs({
    sessionId: sessionId ?? undefined,
    enabled: !remoteSession && Boolean(user) && session.state.connection !== 'revoked',
    isCurrent: tabs.isCurrent,
    attach: tabs.attach
  });
  useEffect(() => {
    setOfficeCollaborationId(documentScope, { restorePreview: false });
  }, [setOfficeCollaborationId, documentScope]);
  const restoredOfficeScope = useRef<{ scope: string; instance?: object } | undefined>(undefined);
  useEffect(() => {
    if (
      office.officeCollaborationKey !== documentScope ||
      (restoredOfficeScope.current?.scope === documentScope &&
        restoredOfficeScope.current.instance === office.officeWorkspaceInstance)
    )
      return;
    restoredOfficeScope.current = {
      scope: documentScope,
      instance: office.officeWorkspaceInstance
    };
    if (session.state.connection === 'revoked') return;
    const selected = tabs.tabs.find((tab) => tab.key === tabs.active);
    if (selected?.kind === 'document') void office.openOfficePreview(selected.file);
  }, [
    documentScope,
    office.officeCollaborationKey,
    office.officeWorkspaceInstance,
    office.openOfficePreview,
    tabs.restored,
    tabs.tabs,
    tabs.active,
    session.state.connection
  ]);
  const hasActiveDocument = tabs.tabs.some(
    (tab) => tab.key === tabs.active && tab.kind === 'document'
  );
  useEffect(() => {
    if (!hasActiveDocument) office.cancelPendingOfficeOpen();
  }, [tabs.active, hasActiveDocument, office.cancelPendingOfficeOpen]);
  const latestTabs = useRef(tabs);
  latestTabs.current = tabs;
  const latestOffice = useRef(office);
  latestOffice.current = office;
  const { open: openTab, openTool, close: closeTab, hideIfActive } = tabs;
  useEffect(() => {
    const comparison = repositoryComparisonFromSearch(location.search);
    if (comparison) {
      openTab(repositoryComparisonTab(comparison));
      const search = new URLSearchParams(location.search);
      search.delete('comparison');
      navigate({ pathname: location.pathname, search: search.toString() }, { replace: true });
      return;
    }
    const reference = repositoryReviewFromSearch(location.search);
    if (!reference) return;
    openTab(repositoryReviewTab(reference));
    const search = new URLSearchParams(location.search);
    search.delete('review');
    navigate({ pathname: location.pathname, search: search.toString() }, { replace: true });
  }, [location.pathname, location.search, navigate, openTab]);
  const [openDocument, setOpenDocument] = useState(false);
  useEffect(() => setOpenDocument(false), [workspaceScope]);
  const workspaceGuards = useWorkspaceGuards();
  const projectOpen = useMemo(
    () => ({
      openProjectFile: (id: string, path: string, options?: { preview?: boolean }) => {
        const preview = latestTabs.current.tabs.find(
          (tab) => tab.kind === 'project-file' && tab.preview
        );
        openTab(
          {
            key: projectFileTabKey(id, path),
            kind: 'project-file',
            projectId: id,
            path,
            title: path.split('/').at(-1) || path,
            ...(options?.preview ? { preview: true } : {})
          },
          undefined,
          options?.preview && preview && workspaceGuards.canReplacePreview(preview.key)
            ? preview.key
            : undefined
        );
      },
      openProjectReference: (id: string, materialId: string, title: string) =>
        openTab({
          key: `project-reference:${id}:${materialId}`,
          kind: 'project-reference',
          projectId: id,
          materialId,
          title
        }),
      openProjectFiles: (id: string) =>
        openTab({
          key: `project-files:${id}`,
          kind: 'project-files',
          projectId: id,
          title:
            latestTabs.current.tabs.find(
              (tab) => tab.kind === 'project-files' && tab.projectId === id
            )?.title ?? interfaceCopy('文件')
        }),
      openGit: (id: string) =>
        openTab({
          key: `git:${id}`,
          kind: 'git',
          projectId: id,
          title: interfaceCopy('源代码管理')
        }),
      openEnvironment: (id: string) =>
        openTab({
          key: `project-environment:${id}`,
          kind: 'project-environment',
          projectId: id,
          title: interfaceCopy('项目依赖')
        }),
      openRepositoryComparison: (reference: RepositoryComparisonReference) =>
        openTab(repositoryComparisonTab(reference)),
      openRepositoryReview: (reference: RepositoryReviewReference) =>
        openTab(repositoryReviewTab(reference)),
      beforeFileChange: async (id: string, path: string) => {
        for (const tab of latestTabs.current.tabs)
          if (
            tab.kind === 'project-file' &&
            tab.projectId === id &&
            (!path || tab.path === path || tab.path.startsWith(path + '/')) &&
            !(await workspaceGuards.canClose(tab.key))
          )
            return false;
        return true;
      },
      fileMoved: (id: string, source: string, destination: string) =>
        latestTabs.current.moveProjectFiles(id, source, destination),
      fileRemoved: (id: string, path: string) =>
        latestTabs.current.closeMany(
          latestTabs.current.tabs
            .filter(
              (tab) =>
                tab.kind === 'project-file' &&
                tab.projectId === id &&
                (tab.path === path || tab.path.startsWith(path + '/'))
            )
            .map((tab) => tab.key)
        )
    }),
    [openTab, closeTab, workspaceGuards.canReplacePreview, workspaceGuards.canClose]
  );
  const setProjectFilesOpener = layout?.setProjectFilesOpener;
  useEffect(() => {
    setProjectFilesOpener?.((id, name) =>
      openTab({
        key: `project-files:${id}`,
        kind: 'project-files',
        projectId: id,
        title: interfaceCopy('{{v0}} · 文件', { v0: name })
      })
    );
    return () => setProjectFilesOpener?.(undefined);
  }, [setProjectFilesOpener, openTab]);
  const activeWorkspaceTab = tabs.tabs.find((tab) => tab.key === tabs.active);
  const fileTreeTab =
    activeWorkspaceTab &&
    (activeWorkspaceTab.kind === 'project-file' ||
      activeWorkspaceTab.kind === 'project-files' ||
      activeWorkspaceTab.kind === 'project-reference' ||
      activeWorkspaceTab.kind === 'project-environment')
      ? activeWorkspaceTab
      : undefined;
  const changesOpen = tabs.active === 'changes';
  const setChangesOpen = useCallback(
    (open: boolean) => {
      if (open) openTool('changes');
      else hideIfActive('changes');
    },
    [openTool, hideIfActive]
  );
  const activeDocumentTab = office.officeFile ? documentTabKey(office.officeFile) : undefined;
  const officeActivation = JSON.stringify([
    documentScope,
    activeDocumentTab,
    office.officeOpenRevision,
    office.officePreviewOpen,
    session.state.connection === 'revoked'
  ]);
  // A newly mounted page may inherit an already-open provider. Its existing
  // preview is a baseline, not a new request to replace the restored active tab.
  const consumedOfficeActivation = useRef<string | undefined>(undefined);
  useEffect(() => {
    if (office.officeCollaborationKey !== documentScope) return;
    // Callback refreshes are not new open requests. In particular, replaying
    // this effect must not replace a start tab or reopen a collapsed workspace.
    if (consumedOfficeActivation.current === officeActivation) return;
    const inherited =
      consumedOfficeActivation.current === undefined &&
      tabs.tabs.some((tab) => tab.kind === 'document' && tab.key === activeDocumentTab);
    consumedOfficeActivation.current = officeActivation;
    if (!office.officeFile || inherited) return;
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
    activeDocumentTab,
    officeActivation,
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
  const consumedDocumentLink = useRef<string | undefined>(undefined);
  useEffect(() => {
    if (!user || (!requestedDocumentId && !requestedAttachmentId)) return;
    const link = JSON.stringify([
      documentScope,
      location.key,
      requestedDocumentId,
      requestedAttachmentId
    ]);
    if (consumedDocumentLink.current === link || consumedWorkspaceDocumentLink(link)) return;
    const controller = new AbortController();
    void apiQuery<FileEntry>('/api/v1/files/entry', {
      query: {
        kind: requestedDocumentId ? 'document' : 'attachment',
        id: requestedDocumentId || requestedAttachmentId
      },
      signal: controller.signal
    })
      .then(async (entry) => {
        if (controller.signal.aborted) return;
        if ((await openFileEntry(entry)) !== false && !controller.signal.aborted) {
          consumedDocumentLink.current = link;
          consumeWorkspaceDocumentLink(link);
        }
      })
      .catch(() => {
        if (!controller.signal.aborted)
          setDocumentOpenError('无法打开这份文档，请检查文件权限后重试。');
      });
    return () => controller.abort();
  }, [
    user?.id,
    user?.tenantId,
    documentScope,
    location.key,
    requestedDocumentId,
    requestedAttachmentId,
    openFileEntry
  ]);
  const selectTab = async (key: string) => {
    if (!tabs.isCurrent()) return false;
    const tab = latestTabs.current.tabs.find((item) => item.key === key);
    if (!tab) return false;
    if (tab.kind !== 'document') office.cancelPendingOfficeOpen();
    if (tab.kind === 'document' && (await office.openOfficePreview(tab.file)) === false)
      return false;
    if (!tabs.isCurrent()) return false;
    tabs.select(key);
    return true;
  };
  const reopeningTab = useRef<object | null>(null);
  const reopenClosedTab = async () => {
    const entry = tabs.lastClosed;
    if (!entry || reopeningTab.current === tabs.scopeToken || !tabs.isCurrent()) return;
    reopeningTab.current = tabs.scopeToken;
    try {
      if (
        entry.tab.kind === 'document' &&
        (await office.openOfficePreview(entry.tab.file)) === false
      )
        return;
      if (tabs.isCurrent()) tabs.restoreClosed(entry);
    } finally {
      if (reopeningTab.current === tabs.scopeToken) reopeningTab.current = null;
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
      if (!tabs.isCurrent() || !(await workspaceGuards.canClose(key))) return false;
      if (!tabs.isCurrent()) return false;
      const closing = latestTabs.current.tabs.find((tab) => tab.key === key);
      if (closing?.kind === 'resource') {
        const policy = workspaceResourcePolicy(closing.provider);
        if (!policy) return false;
        try {
          await policy.close(closing.resourceId);
        } catch (error) {
          setDocumentOpenError(
            error instanceof Error ? error.message : '资源结束尚未确认，请重试。'
          );
          return false;
        }
      }
      return (
        closing?.kind !== 'document' ||
        (await office.canCloseOfficeDocument?.(closing.file)) !== false
      );
    });
    if (!tabs.isCurrent() || !approved.length) return false;
    // The user may have selected, hidden, opened or reordered tabs while saving.
    // Choose a neighbour from the current layout, never from the click-time snapshot.
    const current = latestTabs.current;
    const remaining = current.tabs.filter((tab) => !approved.includes(tab.key));
    const index = current.tabs.findIndex((tab) => tab.key === current.active);
    const next =
      current.tabs.slice(index + 1).find((tab) => !approved.includes(tab.key)) ?? remaining.at(-1);
    if (current.active && approved.includes(current.active) && next && !(await selectTab(next.key)))
      return false;
    if (!tabs.isCurrent()) return false;
    const currentOffice = latestOffice.current;
    const currentDocumentKey = currentOffice.officeFile && documentTabKey(currentOffice.officeFile);
    if (
      currentDocumentKey &&
      approved.includes(currentDocumentKey) &&
      !(current.active && approved.includes(current.active) && next?.kind === 'document')
    )
      currentOffice.closeOfficePreview();
    tabs.closeMany(approved);
    return approved.length === keys.length;
  };
  const closeSelectedTab = (key: string) => closeSelectedTabs([key]);
  const [highlightNotice, setHighlightNotice] = useState<
    { text: string; key: number } | undefined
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
  const [retryPrefill, setRetryPrefill] = useState<{
    text: string;
    key: number;
    sessionId: string;
    attachmentIds: string[];
  }>();
  useEffect(() => {
    if (creatorPrefill || artifactPrefill) setDrawingPrefill(undefined);
  }, [creatorPrefill, artifactPrefill]);
  const openArtifactSnapshot = useCallback(
    async (resourceId: string, versionRef: string) => {
      openTab({
        key: 'artifact:' + resourceId + ':' + versionRef,
        kind: 'artifact',
        title: interfaceCopy('文件快照 · ') + versionRef,
        resourceId,
        versionRef
      });
    },
    [openTab]
  );
  const openArtifact = useOpenSessionArtifact({
    sessionId: sessionId ?? undefined,
    scope: workspaceScope,
    revoked: session.state.connection === 'revoked',
    isCurrent: tabs.isCurrent,
    openDocument: office.openOfficePreview,
    openSnapshot: openArtifactSnapshot,
    onError: setDocumentOpenError
  });
  const [archiveError, setArchiveError] = useState<string>();
  // 交互面板标记的目标（§12.3）：等待随下一次补充（steer）发送；同一观察
  // 重复标记同一目标时替换（更新说明），上限 16 条（与服务端一致）。
  const [pendingAnnotations, setPendingAnnotations] = useState<SessionTargetAnnotationMark[]>([]);
  const addPendingAnnotation = useCallback((mark: SessionTargetAnnotationMark) => {
    setPendingAnnotations((prior) => {
      const key = (entry: SessionTargetAnnotationMark) =>
        `${entry.resourceId}:${entry.observationId}:${entry.targetRef}`;
      const next = [...prior.filter((entry) => key(entry) !== key(mark)), mark];
      return next.length > 16 ? next.slice(next.length - 16) : next;
    });
  }, []);
  const [editingTitle, setEditingTitle] = useState(false);
  const [projectAction, setProjectAction] = useState<'choose' | 'remove'>();
  const [titleDraft, setTitleDraft] = useState('');
  const [titleError, setTitleError] = useState<string>();
  const [savingTitle, setSavingTitle] = useState(false);
  const [changingLifecycle, setChangingLifecycle] = useState(false);
  const activeSession = useRef(sessionId);
  activeSession.current = sessionId;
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
    setBranching(undefined);
    setBranchError(undefined);
    setRecoveryRequest(undefined);
    setRecoveryError(undefined);
    setRecovering(false);
  }, [sessionId]);
  const state = session.state;
  const companionTitle = state.session?.personalCompanion ? sessionTitle(state.session) : undefined;
  // Titles also change by agent or by another member; the history list follows.
  const shownTitle = useRef<{ id: string; title: string; historyRequested: boolean } | null>(null);
  const observedSessionId = state.session?.id;
  const observedTitle = state.session?.title;
  const observedProjectId = remoteSession ? null : state.session?.projectId;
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
  const deniedHistory = useRef<string | null>(null);
  useEffect(() => {
    if (state.connection !== 'revoked') {
      deniedHistory.current = null;
      return;
    }
    shownTitle.current = null;
    if (deniedHistory.current === workspaceScope) return;
    deniedHistory.current = workspaceScope;
    if (!remoteSession) refreshHistory?.();
  }, [state.connection, remoteSession, refreshHistory, workspaceScope]);
  const recentHistory = layout?.recentHistory;
  useEffect(() => {
    if (observedSessionId === undefined || observedTitle === undefined) return;
    const prior = shownTitle.current;
    const sameTitle = prior?.id === observedSessionId && prior.title === observedTitle;
    const historyRequested = sameTitle && prior.historyRequested;
    // The first snapshot may already contain a buffered rename. In that case
    // there is no visible title transition, but the earlier navigation read
    // can still be stale. Reconcile it once, including when it finishes later.
    const historyBehind =
      !remoteSession &&
      recentHistory &&
      !recentHistory.loading &&
      !recentHistory.error &&
      recentHistory.sessions.find((entry) => entry.id === observedSessionId)?.title !==
        observedTitle;
    const refresh =
      (prior?.id === observedSessionId && !sameTitle) || (historyBehind && !historyRequested);
    shownTitle.current = {
      id: observedSessionId,
      title: observedTitle,
      historyRequested: historyRequested || Boolean(refresh)
    };
    if (refresh) refreshHistory?.();
  }, [observedSessionId, observedTitle, recentHistory, refreshHistory, remoteSession]);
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
  const queuePresentation = useMemo(() => inputQueuePresentation(state), [state]);
  const artifacts = useMemo(() => artifactItems(state), [state]);
  const questions = useMemo(() => openQuestions(state), [state]);
  const waitingDecision = Object.values(state.items).some((item) => {
    const decision = (
      item.payload as { decision?: { providerKind: string; status: string } } | null
    )?.decision;
    return decision?.providerKind === 'human' && ['pending', 'answered'].includes(decision.status);
  });
  const decisionNeedsResponse = Object.values(state.items).some((item) => {
    const decision = (
      item.payload as { decision?: { providerKind: string; status: string } } | null
    )?.decision;
    return decision?.providerKind === 'human' && decision.status === 'pending';
  });
  const approvals = useMemo(() => pendingApprovals(orderedItems(state)), [state, i18n.language]);
  const creators = useSessionCreators({
    identity: user ? `${user.tenantId}:${user.id}` : null,
    sessionId,
    enabled:
      Boolean(user) &&
      !user?.unavailableFeatures?.includes('sessionAuthoring') &&
      state.connection !== 'revoked' &&
      (!sessionId || state.role === 'owner'),
    eventHead: state.eventHead,
    hasOtherInteraction: waitingDecision || questions.length > 0 || approvals.length > 0
  });
  const optimizers = useSessionOptimizations({
    identity: user ? `${user.tenantId}:${user.id}` : null,
    sessionId,
    enabled:
      Boolean(user) &&
      !user?.unavailableFeatures?.includes('sessionAuthoring') &&
      state.connection !== 'revoked' &&
      (!sessionId || state.role === 'owner'),
    eventHead: state.eventHead,
    hasOtherInteraction: waitingDecision || questions.length > 0 || approvals.length > 0
  });

  const canViewAuthoring =
    Boolean(user) && state.connection !== 'revoked' && state.role === 'owner';
  const hasAuthoring =
    canViewAuthoring && (creators.creations.length > 0 || optimizers.jobs.length > 0);
  const authoringReady =
    canViewAuthoring && state.status === 'ready' && state.session?.id === sessionId;
  const progress = useSessionProgressNotices({
    scope: workspaceScope,
    creations: creators.creations,
    creationsLoaded: authoringReady && creators.loaded,
    optimizations: optimizers.jobs,
    optimizationsLoaded: authoringReady && optimizers.loaded
  });
  const progressNotices = progress.notices.filter((notice) => notice.file || canViewAuthoring);
  useGeneratedOfficeNotice({
    sessionId,
    scope: workspaceScope,
    state,
    artifacts,
    isCurrent: tabs.isCurrent,
    onGenerated: progress.addOffice
  });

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
    decision: 'approved' | 'rejected' | 'remember' | 'task',
    offerDigest?: string
  ) => {
    // A failure (stale digest, already-decided, run ended) surfaces through
    // refresh: the item payload then carries the durable truth.
    try {
      await decideRunApproval(runId, callId, { requestDigest, decision, offerDigest });
    } finally {
      await session.refresh();
    }
  };
  const changePanel = (value: Panel) => openTool(value);
  const goalJumpDone = useRef('');
  useEffect(() => {
    if (!state.session || new URLSearchParams(location.search).get('panel') !== 'goals') return;
    const key = `${sessionId}:${location.key}`;
    if (goalJumpDone.current === key) return;
    goalJumpDone.current = key;
    openTool('goals');
  }, [sessionId, location.key, location.search, state.session, openTool]);
  useEffect(() => {
    if (!highlightNotice) return;
    const timer = window.setTimeout(() => setHighlightNotice(undefined), 6000);
    return () => window.clearTimeout(timer);
  }, [highlightNotice]);
  const sourceJumpDone = useRef('');
  useEffect(() => {
    const query = new URLSearchParams(location.search);
    const itemId = query.get('highlightItem');
    const resourceId = query.get('highlightResource'),
      versionRef = query.get('highlightVersion');
    const key = sessionId + location.search;
    if (sourceJumpDone.current === key || !state.session) return;
    if (resourceId && versionRef) {
      openArtifact(resourceId, versionRef, 'snapshot');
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
  const referenceArtifact = (resourceReference: { resourceId: string; versionRef: string }) => {
    if (!sessionId) return;
    setCreatorPrefill(undefined);
    setArtifactPrefill((prior) => ({
      text: '基于这份文件的所选版本：',
      key: (prior?.key ?? 0) + 1,
      sessionId,
      resourceReference
    }));
    tabs.hide();
  };
  const renderTab = (tab: SessionTab, actionsContainer: HTMLElement | null) => {
    if (state.connection === 'revoked')
      return <p className="sess-muted">{interfaceCopy('会话访问权限已失效')}</p>;
    if (tab.kind === 'resource')
      return (
        <WorkspaceResourceView
          tab={tab}
          onTitle={(title) => tabs.rename(tab.key, title)}
          onAsk={(text) => {
            setArtifactPrefill(undefined);
            setCreatorPrefill(undefined);
            setDrawingPrefill({
              scope: workspaceScope,
              text,
              key: `business-use-${++creatorUseSequence.current}`
            });
            tabs.hide();
          }}
        />
      );
    if (tab.kind === 'plugin')
      return <PluginWorkspaceSurface tab={tab} contributions={contributionUI.workspace} />;
    if (tab.kind === 'whiteboard')
      return (
        <WhiteboardSurface
          boardId={tab.boardId}
          sessionId={sessionId}
          tabKey={tab.key}
          registerGuard={workspaceGuards.register}
          onOpen={(id, title) =>
            tabs.open({ key: `whiteboard:${id}`, kind: 'whiteboard', boardId: id, title })
          }
          onAsk={(text, files, attachmentIds) => {
            setArtifactPrefill(undefined);
            setCreatorPrefill(undefined);
            setDrawingPrefill({
              scope: workspaceScope,
              text,
              files,
              attachmentIds,
              key: `whiteboard-use-${++creatorUseSequence.current}`
            });
            tabs.hide();
          }}
        />
      );
    if (tab.kind === 'project-files')
      return <ProjectFilesHome key={tab.projectId} projectId={tab.projectId} />;
    if (tab.kind === 'project-reference')
      return (
        <ProjectReferencePreview
          key={tab.key}
          projectId={tab.projectId}
          materialId={tab.materialId}
        />
      );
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
    if (tab.kind === 'project-environment') return <ProjectEnvironment projectId={tab.projectId} />;
    if (tab.kind === 'repository-comparison')
      return <RepositoryComparisonWorkspace reference={tab.reference} />;
    if (tab.kind === 'repository-review')
      return <RepositoryReviewWorkspace reference={tab.reference} />;
    if (tab.kind === 'start')
      return (
        <SessionTabStart
          hasSession={Boolean(sessionId)}
          personalCompanion={state.session?.personalCompanion}
          onOpen={openTool}
          onOpenFile={() => setOpenDocument(true)}
          onWhiteboard={
            whiteboard.available
              ? () =>
                  tabs.open({
                    key: 'whiteboard-library',
                    kind: 'whiteboard',
                    title: interfaceCopy('白板')
                  })
              : undefined
          }
        >
          <WorkspaceResourceLaunchers
            target={{
              ...(sessionId ? { sessionId } : {}),
              ...((state.session?.projectId ?? projectId)
                ? { projectId: (state.session?.projectId ?? projectId)! }
                : {})
            }}
            onOpen={(tab) => {
              if (!tabs.isCurrent()) return false;
              tabs.open(tab);
              return true;
            }}
          />
        </SessionTabStart>
      );
    if (tab.kind === 'changes')
      return (
        <SessionChangesCard
          hidden={!changesOpen}
          artifacts={artifacts}
          onOpenWorkingFile={() => {}}
          onClose={() => setChangesOpen(false)}
          onOpen={(resourceId, versionRef, mode) => {
            openArtifact(resourceId, versionRef, mode);
            setChangesOpen(false);
          }}
        >
          {hasAuthoring ? (
            <div className="sess-changes-authoring">
              {sessionId && (
                <AuthoringToolApprovals
                  sessionId={sessionId}
                  enabled={
                    state.session?.lifecycle === 'open' &&
                    state.role === 'owner' &&
                    (creators.creations.some((job) => job.state === 'testing') ||
                      optimizers.jobs.some((job) => job.state === 'running'))
                  }
                />
              )}
              <SessionOptimizationCards {...optimizers} />
              <SessionCreationCards
                creations={creators.creations}
                busyId={creators.busyId}
                error={creators.error}
                readOnly={state.session?.lifecycle !== 'open' || state.role !== 'owner'}
                onDecision={creators.onDecision}
                onPrepare={creators.onPrepare}
                onExecution={creators.onExecution}
                onCancel={creators.onCancel}
                onResume={creators.onResume}
                cancelBusyId={creators.cancelBusyId}
                onUse={(artifact) => {
                  if (!sessionId || !artifact.publication) return;
                  const agent =
                    artifact.kind === 'agent'
                      ? {
                          id: artifact.entityId,
                          name: localizedAssetField(artifact, 'name', i18n.language),
                          subtitle: localizedAssetField(artifact, 'summary', i18n.language)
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
                            name: localizedAssetField(artifact, 'name', i18n.language)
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
    if (tab.kind === 'interaction-resource')
      return (
        <InteractionView
          resourceId={tab.resourceId}
          layout="workspace"
          active={tabs.active === tab.key}
          resourceKind={tab.resourceKind}
          onAnnotate={addPendingAnnotation}
        />
      );
    if (tab.kind === 'browser' || tab.kind === 'computer')
      return <InteractionResourcesPane kind={tab.kind} onOpenResource={openInteractionResource} />;
    if (tab.kind === 'file')
      return (
        <FilePreviewTab
          actionsContainer={actionsContainer}
          entry={tab.entry}
          onClose={() => closeSelectedTab(tab.key)}
        />
      );
    if (tab.kind === 'artifact')
      return (
        <ArtifactPane
          sessionId={sessionId ?? undefined}
          artifacts={artifacts}
          focus={
            tab.kind === 'artifact'
              ? { resourceId: tab.resourceId, versionRef: tab.versionRef, key: 0 }
              : undefined
          }
          actionsContainer={actionsContainer}
          onTitle={(title) => tabs.rename(tab.key, title)}
          onBrowse={() => openTool('changes')}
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
    <header
      className="sess-header"
      data-mobile-detail={mobile || undefined}
      onKeyDown={onWorkspaceKeyDown}
    >
      {mobile && sessionId ? (
        <ControlButton
          htmlType="button"
          className="sess-icon-button"
          aria-label={interfaceCopy('返回首页')}
          onClick={() => {
            if (layout?.beforeNavigate?.() ?? true) {
              const back = location.state?.sessionReturnTo;
              navigate(
                typeof back === 'string' && /^\/(?:\?|$)/.test(back)
                  ? back
                  : remoteSession
                    ? `/?homeDevice=${encodeURIComponent(remoteSession.deviceId)}`
                    : '/'
              );
            }
          }}
        >
          <ChevronLeft size={24} />
        </ControlButton>
      ) : null}
      {layout && (mobile || !layout.historyOpen) && (!mobile || remoteSession || !sessionId) ? (
        <ControlButton
          htmlType="button"
          className="sess-icon-button"
          aria-label={interfaceCopy(layout.historyOpen ? '收起会话历史' : '展开会话历史')}
          aria-expanded={layout.historyOpen}
          onClick={layout.toggleHistory}
        >
          {mobile ? <NavigationMenuIcon /> : <PanelLeft size={17} />}
        </ControlButton>
      ) : null}
      <div className="sess-header-main">
        {remoteSession && (
          <span className="sess-status">
            {state.session?.remoteAccess?.label ?? interfaceCopy('远端设备')}
          </span>
        )}
        <NativeAgentBadge source={state.session?.externalAgent} />
        {(location.state as { nativeCatalogTruncated?: boolean } | null)
          ?.nativeCatalogTruncated && (
          <small role="status">{interfaceCopy('已加载部分本机会话，数量超过本次读取上限。')}</small>
        )}
        {!remoteSession && state.session?.projectId ? (
          <SessionProjectBreadcrumb
            key={state.session.projectId}
            projectId={state.session.projectId}
            sessionId={state.session.id}
          >
            <CollaborationTitle
              key={state.session.id}
              title={companionTitle ?? (state.session.title.trim() || interfaceCopy('新的会话'))}
            />
          </SessionProjectBreadcrumb>
        ) : !state.session && sessionId ? (
          <h1 aria-busy={state.status !== 'error'} aria-label={interfaceCopy('会话标题')}>
            <span className="sess-title-placeholder" aria-hidden="true" />
          </h1>
        ) : state.session ? (
          <h1 title={companionTitle ?? state.session?.title}>
            <CollaborationTitle
              key={state.session?.id ?? sessionId}
              title={
                state.session
                  ? (companionTitle ?? (state.session.title.trim() || interfaceCopy('新的会话')))
                  : interfaceCopy('新的会话')
              }
            />
          </h1>
        ) : mobile && !projectId ? (
          <h1>{interfaceCopy('新的会话')}</h1>
        ) : null}
        {state.session?.lifecycle === 'archived' ? (
          <span className="sess-status">{interfaceCopy('已归档')}</span>
        ) : state.session?.dispatchPaused ? (
          <span className="sess-status">{interfaceCopy('已暂停')}</span>
        ) : decisionNeedsResponse ? (
          <span className="sess-status">
            <ProductStatus domain="task" value="waiting" />
          </span>
        ) : approvals.length ? (
          <span className="sess-status">
            <ProductStatus
              domain="task"
              value="waiting"
              description={
                remoteSession && !state.session?.remoteAccess?.actions.includes('approval.respond')
                  ? interfaceCopy('请在远端设备确认')
                  : undefined
              }
            />
          </span>
        ) : waiting ? (
          <span className="sess-status">
            <ProductStatus
              domain="task"
              value="waiting"
              description={remoteSession ? interfaceCopy('请在远端设备回应') : undefined}
            />
          </span>
        ) : state.liveRun ? (
          <span className="sess-status">
            <span className="sess-live-dot" />
            <ProductStatus domain="task" value="running" />
          </span>
        ) : hasPendingSessionInput(state) ? (
          <span className="sess-status">
            <ProductStatus domain="task" value="queued" />
          </span>
        ) : null}
      </div>
      <div className="sess-header-actions">
        {(!mobile || !sessionId) &&
          contributionUI.actions.map((action) => (
            <ControlButton
              key={action.key}
              className="sess-contribution-action"
              aria-label={action.label}
              aria-expanded={action.expanded}
              disabled={Boolean(action.disabledReason)}
              title={action.disabledReason}
              onClick={action.onExecute}
            >
              {action.icon ? <action.icon size={18} /> : null}
              {action.label}
            </ControlButton>
          ))}
        {!remoteSession && mobile ? (
          <SessionViewSwitch
            workspaceActive={Boolean(tabs.active)}
            onConversation={() => tabs.hide()}
            onWorkspace={() => {
              if (tabs.resumeKey) void selectTab(tabs.resumeKey);
              else tabs.newTab();
            }}
          />
        ) : !remoteSession && !tabs.active ? (
          <ControlButton
            htmlType="button"
            className="sess-icon-button"
            aria-label={tabs.resumeKey ? interfaceCopy('恢复工作区') : interfaceCopy('打开工作区')}
            title={tabs.resumeKey ? interfaceCopy('恢复工作区') : interfaceCopy('打开工作区')}
            onClick={() => (tabs.resumeKey ? void selectTab(tabs.resumeKey) : tabs.newTab())}
          >
            <PanelRightOpen size={18} />
          </ControlButton>
        ) : null}
        {!remoteSession &&
        (!mobile || !sessionId) &&
        (artifacts.length || office.officeFile || hasAuthoring) ? (
          <ControlButton
            htmlType="button"
            className="sess-icon-button"
            aria-label={interfaceCopy('切换产物与变更')}
            title={interfaceCopy('产物与变更')}
            aria-expanded={changesOpen}
            aria-controls="session-file-changes"
            onClick={() => {
              setChangesOpen(!changesOpen);
            }}
          >
            <ListFilter size={18} />
          </ControlButton>
        ) : null}
        {(!remoteSession || state.session?.remoteAccess?.actions.includes('control.stop')) &&
        state.session?.dispatchPaused ? (
          <ControlButton
            htmlType="button"
            className="sess-toolbar-button"
            onClick={() => void session.resume()}
          >
            {interfaceCopy('继续')}
          </ControlButton>
        ) : null}
        {(state.connection === 'revoked' && state.control?.canStop) ||
        ((!remoteSession || state.session?.remoteAccess?.actions.includes('control.stop')) &&
          state.session?.lifecycle === 'open' &&
          !state.session.dispatchPaused &&
          ['owner', 'editor'].includes(state.role ?? '') &&
          (state.liveRun || hasPendingSessionInput(state))) ? (
          <ControlButton
            htmlType="button"
            className="sess-toolbar-button"
            onClick={() => void session.stop()}
          >
            {interfaceCopy('停止')}
          </ControlButton>
        ) : null}
        {(!remoteSession || state.session?.remoteAccess?.actions.includes('control.stop')) &&
        waiting &&
        !state.session?.dispatchPaused ? (
          <ControlButton
            htmlType="button"
            className="sess-toolbar-button"
            onClick={() => void session.stop()}
          >
            {interfaceCopy('停止等待')}
          </ControlButton>
        ) : null}
        {!remoteSession && sessionId ? (
          <Dropdown
            trigger={['click']}
            placement="bottomRight"
            menu={{
              className: mobile ? 'sess-actions-menu-mobile' : undefined,
              items: [
                ...(mobile
                  ? [
                      ...(layout && !layout.historyOpen
                        ? [
                            {
                              key: 'history',
                              label: interfaceCopy('展开会话历史'),
                              icon: <PanelLeft size={18} />
                            }
                          ]
                        : []),
                      ...contributionUI.actions.map((action) => ({
                        key: action.key,
                        label: action.label,
                        title: action.disabledReason,
                        disabled: Boolean(action.disabledReason),
                        icon: action.icon ? <action.icon size={18} /> : undefined
                      })),
                      ...(artifacts.length || office.officeFile || hasAuthoring
                        ? [
                            {
                              key: 'changes',
                              label: interfaceCopy('产物与变更'),
                              icon: <ListFilter size={18} />
                            }
                          ]
                        : []),
                      { type: 'divider' as const }
                    ]
                  : []),
                {
                  key: 'open-document',
                  label: interfaceCopy('打开文档…'),
                  icon: <Files size={15} />
                },
                { key: 'goals', label: interfaceCopy('目标与续行'), icon: <Target size={15} /> },
                {
                  key: 'fork',
                  label: interfaceCopy('建立分支'),
                  icon: <Split size={15} style={{ transform: 'rotate(90deg)' }} />
                },
                {
                  key: 'participants',
                  label: interfaceCopy('参与与权限'),
                  icon: <Users size={15} />
                },
                ...(state.role === 'owner'
                  ? [
                      {
                        key: 'rename',
                        label: interfaceCopy('重命名会话'),
                        icon: <Pencil size={15} />
                      },
                      ...(state.session && state.connection !== 'revoked'
                        ? [
                            {
                              key: 'choose-project',
                              icon: <FolderInput size={15} />,
                              label: state.session.projectId
                                ? interfaceCopy('移动到其他项目')
                                : interfaceCopy('添加到项目'),
                              disabled: !!state.liveRun || queue.length > 0 || session.submitting
                            },
                            ...(state.session.projectId
                              ? [
                                  {
                                    key: 'remove-project',
                                    icon: <FolderMinus size={15} />,
                                    label: interfaceCopy('移出项目'),
                                    disabled:
                                      !!state.liveRun || queue.length > 0 || session.submitting
                                  }
                                ]
                              : [])
                          ]
                        : [])
                    ]
                  : []),
                ...(state.role === 'owner'
                  ? [
                      { type: 'divider' as const },
                      {
                        key: 'archive',
                        label:
                          state.session?.lifecycle === 'archived'
                            ? interfaceCopy('恢复会话')
                            : interfaceCopy('归档会话'),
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
                const action = contributionUI.actions.find((entry) => entry.key === key);
                if (action) {
                  if (!action.disabledReason) action.onExecute();
                } else if (key === 'archive') {
                  if (state.session?.lifecycle === 'archived') void changeLifecycle();
                  else
                    lifecycleModal.confirm({
                      title: interfaceCopy('归档当前会话？'),
                      content: '归档后将锁定输入，已有会话内容保留，可从历史记录中恢复。',
                      okText: interfaceCopy('归档会话'),
                      cancelText: interfaceCopy('取消'),
                      okButtonProps: { danger: true },
                      onOk: changeLifecycle
                    });
                } else if (key === 'history') layout?.toggleHistory();
                else if (key === 'changes') setChangesOpen(!changesOpen);
                else if (key === 'choose-project') setProjectAction('choose');
                else if (key === 'remove-project') setProjectAction('remove');
                else if (key === 'rename') {
                  setTitleDraft(state.session?.title ?? '');
                  setTitleError(undefined);
                  setEditingTitle(true);
                } else if (key === 'open-document') setOpenDocument(true);
                else changePanel(key as Panel);
              }
            }}
          >
            <ControlButton
              htmlType="button"
              className="sess-icon-button"
              aria-label={interfaceCopy('会话操作')}
            >
              <MoreHorizontal size={18} />
            </ControlButton>
          </Dropdown>
        ) : null}
      </div>
    </header>
  );
  return (
    <FileEditingProvider draftScope={user ? workspaceScope : undefined} continuation={continuation}>
      {lifecycleModalHolder}
      {user &&
        state.connection !== 'revoked' &&
        [
          ...new Set([
            projectId,
            state.session?.projectId,
            ...tabs.tabs.flatMap((tab) => ('projectId' in tab ? [tab.projectId] : []))
          ])
        ]
          .filter((id): id is string => Boolean(id))
          .map((id) => <ProjectFileUpdates key={`${workspaceScope}:${id}`} projectId={id} />)}
      <FileOpenProvider openFile={openFileEntry} project={projectOpen}>
        <DocumentCollaborationSync documentId={workingDocumentId}>
          {documentOpenError || office.officeOpenError ? (
            <p role="alert" className="sess-notice">
              {documentOpenError || office.officeOpenError}
            </p>
          ) : null}
          {desktopWindow?.embedded
            ? desktopWindow.titlebarElement && createPortal(header, desktopWindow.titlebarElement)
            : header}
          {state.session?.agentDraftTarget &&
          state.role === 'owner' &&
          state.session.lifecycle === 'open' &&
          !remoteSession &&
          state.connection !== 'revoked' ? (
            <AgentDraftSessionActions
              sessionId={state.session.id}
              target={state.session.agentDraftTarget}
              items={orderedItems(state)}
            />
          ) : null}
          {state.connection === 'offline' || state.connection === 'revoked' ? (
            <div className="sess-connection-banner" role="status">
              {state.connection === 'revoked'
                ? interfaceCopy('会话访问权限已失效')
                : interfaceCopy('连接中断，正在恢复显示；执行状态以服务端记录为准')}
              {state.connection === 'offline' && (
                <ControlButton onClick={() => void session.reconnect()}>重新连接</ControlButton>
              )}
            </div>
          ) : null}
          <div className="sess-content">
            <div className="sess-content-layout">
              {user &&
              state.connection !== 'revoked' &&
              !tabs.active &&
              progressNotices.length > 0 ? (
                <SessionProgressCard
                  notices={progressNotices}
                  onClose={() => progress.dismiss()}
                  onOpen={async (notice) => {
                    if (notice.file) {
                      if ((await office.openOfficePreview(notice.file)) === false) return;
                    } else openTool('changes');
                    progress.dismiss(notice.key);
                  }}
                />
              ) : null}
              <section
                ref={documentSplit.ref}
                className="sess-collaboration"
                onKeyDown={onWorkspaceKeyDown}
                style={documentSplit.style}
                data-document-layout={documentSplit.mode}
                data-document-side="right"
                data-full={tabs.full}
                aria-label={interfaceCopy('对话与协作')}
              >
                <div className="sess-workspace agent-document-conversation">
                  <div className="sess-conversation" data-start={showStart || undefined}>
                    {state.session?.nativeHistory?.state === 'unsupported' && (
                      <div className="sess-connection-banner" role="status">
                        {interfaceCopy('暂不支持读取原应用会话记录')}
                      </div>
                    )}
                    {!remoteSession && state.session?.personalCompanion && sessionId ? (
                      <PersonalCompanionPanel key={sessionId} sessionId={sessionId} />
                    ) : null}
                    {!user ? (
                      <div className="sess-load-state" role="status">
                        <p>
                          {authStatus === 'loading'
                            ? interfaceCopy('正在验证登录状态…')
                            : interfaceCopy('登录后继续查看会话。')}
                        </p>
                        {authStatus !== 'loading' ? (
                          <ControlButton
                            htmlType="button"
                            className="sess-chip-button"
                            onClick={() => requestLogin('manual')}
                          >
                            {interfaceCopy('登录 KeeCo')}
                          </ControlButton>
                        ) : null}
                      </div>
                    ) : state.status === 'error' ? (
                      <div className="sess-load-state" role="alert">
                        <p>{state.error ?? interfaceCopy('会话读取失败')}</p>
                        <ControlButton
                          htmlType="button"
                          className="sess-chip-button"
                          onClick={() => void session.refresh()}
                        >
                          {interfaceCopy('重新加载')}
                        </ControlButton>
                      </div>
                    ) : projectId ? (
                      <ProjectOverview
                        key={projectId}
                        projectId={projectId}
                        contribution={agendaProject}
                        onAvailability={projectAvailable}
                      />
                    ) : showStart ? null : (
                      <SessionTimeline
                        backgroundRunIds={contributionUI.backgroundRunIds}
                        agentProfile={
                          state.session?.externalAgent
                            ? externalAgentProfile(state.session.externalAgent.provider)
                            : undefined
                        }
                        supplementalEntries={contributionUI.timelineEntries}
                        sessionKey={sessionId ?? 'new'}
                        bottomRequest={bottomRequest}
                        state={state}
                        draft={!sessionId}
                        inheritedMessages={
                          state.session?.nativeHistory?.state === 'ready'
                            ? state.session.nativeHistory.projected
                              ? []
                              : state.session.nativeHistory.messages
                            : session.inheritedMessages
                        }
                        showForkOrigin={session.showForkOrigin}
                        hasOlder={session.hasOlder}
                        loadingOlder={session.loadingOlder}
                        onLoadOlder={session.loadOlder}
                        onSurfaceApplied={() => void session.refresh()}
                        onOpenArtifact={remoteSession ? undefined : openArtifact}
                        onBranch={
                          !remoteSession && user && state.connection !== 'revoked'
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
                        onOpenSession={
                          remoteSession ? undefined : (id) => navigate(`/session/${id}`)
                        }
                      >
                        {!remoteSession &&
                        user &&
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
                        {!remoteSession &&
                        user &&
                        state.connection !== 'revoked' &&
                        state.liveRun &&
                        state.session?.mainRunId ? (
                          <McpInputRequests
                            key={state.session.mainRunId}
                            runId={state.session.mainRunId}
                            sessionId={state.session.id}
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
                        readOnly={Boolean(remoteSession)}
                        queued={queuePresentation.queued}
                        continuationPending={queuePresentation.continuationPending}
                        rejected={state.inputs.filter((input) => input.status === 'rejected')}
                        onRetry={
                          !remoteSession ||
                          state.session?.remoteAccess?.actions.includes('input.submit')
                            ? (input) => {
                                if (sessionId)
                                  setRetryPrefill({
                                    text: input.text ?? '',
                                    key: ++highlightNoticeSeq.current,
                                    sessionId,
                                    attachmentIds: input.attachmentVersionIds ?? []
                                  });
                              }
                            : undefined
                        }
                        onWithdraw={session.withdraw}
                        onEdit={session.editQueued}
                        paused={state.session?.dispatchPaused}
                        running={!!state.liveRun}
                        onPause={
                          !remoteSession &&
                          state.session?.lifecycle === 'open' &&
                          ['owner', 'editor'].includes(state.role ?? '')
                            ? session.pause
                            : undefined
                        }
                        onResume={
                          (!remoteSession ||
                            state.session?.remoteAccess?.actions.includes('control.stop')) &&
                          state.session?.lifecycle === 'open' &&
                          ['owner', 'editor'].includes(state.role ?? '')
                            ? session.resume
                            : undefined
                        }
                      />
                      {session.controlError || archiveError || branchError ? (
                        <p className="sess-notice" role="alert">
                          {session.controlError ?? archiveError ?? branchError}
                        </p>
                      ) : null}
                    </div>
                    <SessionComposerAdapter
                      contributions={contributionUI.composer}
                      commands={creators.commands}
                      workspaceCommands={whiteboard.commands}
                      onCreatorHumanInput={async (text) =>
                        (await optimizers.onHumanInput(text)) || creators.onHumanInput(text)
                      }
                      key={`${sessionId ?? projectId ?? 'new'}:${state.session?.recovery?.id ?? 'current'}:${draftGeneration}`}
                      scope={
                        sessionId
                          ? `session:${remoteSession ? remoteSessionKey(remoteSession) : sessionId}`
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
                      agentInstallationId={selectedAgent?.installationId}
                      agentInstallationRevisionId={selectedAgent?.installationRevisionId}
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
                        retryPrefill && retryPrefill.sessionId === sessionId
                          ? retryPrefill
                          : drawingPrefill && drawingPrefill.scope === workspaceScope
                            ? drawingPrefill
                            : creatorPrefill && creatorPrefill.sessionId === sessionId
                              ? creatorPrefill
                              : artifactPrefill && artifactPrefill.sessionId === sessionId
                                ? artifactPrefill
                                : launchSkills
                                  ? {
                                      text: '',
                                      key: location.key,
                                      ...(launchSkills.length === 1
                                        ? { skillReference: launchSkills[0] }
                                        : { skillReferences: launchSkills }),
                                      oncePerNavigation: true
                                    }
                                  : launchPrompt
                                    ? {
                                        text: launchPrompt,
                                        key: location.key,
                                        plugins: launchPlugins,
                                        oncePerNavigation: true
                                      }
                                    : undefined
                      }
                      locked={
                        (!!projectId && readyProject !== projectId) ||
                        recovering ||
                        state.session?.lifecycle === 'archived' ||
                        state.connection === 'revoked' ||
                        (!!remoteSession &&
                          !state.session?.remoteAccess?.actions.includes('input.submit'))
                      }
                      pendingAnnotations={pendingAnnotations}
                      onRemoveAnnotation={(index) =>
                        setPendingAnnotations((prior) => prior.filter((_, i) => i !== index))
                      }
                      onAnnotationsSent={() => setPendingAnnotations([])}
                      attachedTop={
                        user &&
                        state.connection !== 'revoked' &&
                        sessionId &&
                        ((!remoteSession &&
                          (questions.length > 0 ||
                            connectionRequests.requests.length > 0 ||
                            !!connectionRequests.error)) ||
                          ((!remoteSession ||
                            state.session?.remoteAccess?.actions.includes('approval.respond')) &&
                            approvals.length > 0)) ? (
                          <>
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
                              questions={remoteSession ? [] : questions}
                              approvals={
                                !remoteSession ||
                                state.session?.remoteAccess?.actions.includes('approval.respond')
                                  ? approvals
                                  : []
                              }
                              allowPersistentPermission={!remoteSession}
                              onAnswer={answer}
                              onDecideApproval={(request, decision, offerDigest) =>
                                decideApproval(
                                  request.runId,
                                  request.callId,
                                  request.requestDigest,
                                  decision,
                                  offerDigest
                                )
                              }
                            />
                          </>
                        ) : null
                      }
                    />
                  </div>
                </div>
                <SessionTabs
                  scopeToken={tabs.scopeToken}
                  tabs={tabs.tabs}
                  active={tabs.active}
                  full={tabs.full}
                  resize={documentSplit.resize}
                  onSelect={selectTab}
                  onPin={tabs.pin}
                  onReorder={tabs.reorder}
                  onReopen={tabs.lastClosed ? () => void reopenClosedTab() : undefined}
                  onNewResource={(kind) => tabs.openTool(kind)}
                  onNew={(full) => {
                    office.cancelPendingOfficeOpen();
                    tabs.newTab(full);
                  }}
                  onHide={tabs.hide}
                  onToggleFull={tabs.toggleFull}
                  onClose={closeSelectedTab}
                  onCloseMany={closeSelectedTabs}
                  onOpen={() => setOpenDocument(true)}
                  navigationPane={
                    fileTreeTab ? (
                      <FileNavigationRail key={fileTreeTab.projectId}>
                        <ProjectFilesNavigation
                          projectId={fileTreeTab.projectId}
                          selectedPath={
                            fileTreeTab.kind === 'project-file'
                              ? fileTreeTab.path
                              : fileTreeTab.kind === 'project-reference'
                                ? projectReferenceKey(fileTreeTab.materialId)
                                : undefined
                          }
                        />
                      </FileNavigationRail>
                    ) : undefined
                  }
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
          {drawing?.scope === workspaceScope && state.connection !== 'revoked' && (
            <WhiteboardDialog
              key={workspaceScope}
              boardId={drawing.id}
              sessionId={sessionId ?? undefined}
              onClose={() => setDrawing(undefined)}
              onAsk={(text, files) => {
                setArtifactPrefill(undefined);
                setCreatorPrefill(undefined);
                setDrawingPrefill({
                  scope: workspaceScope,
                  text,
                  files,
                  key: `whiteboard-use-${++creatorUseSequence.current}`
                });
              }}
            />
          )}
          {openDocument && state.connection !== 'revoked' ? (
            <OpenDocumentDialog
              key={workspaceScope}
              onOpen={openFileEntry}
              onClose={() => setOpenDocument(false)}
            />
          ) : null}
          {contributionUI.overlays.map((entry) => (
            <Fragment key={entry.key}>{entry.node}</Fragment>
          ))}
          <Modal
            title={interfaceCopy('回到此检查点？')}
            open={!!recoveryRequest}
            okText={interfaceCopy('回到检查点')}
            cancelText={interfaceCopy('取消')}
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
              {interfaceCopy(
                '将回到这条消息发送前，移除当前对话中的这条消息及后续内容，并将原消息、附件引用和运行模式恢复到输入框。当前未发送的草稿会被替换。'
              )}
            </p>
            <p>{interfaceCopy('本次仅恢复对话和输入。文件以及工具已经产生的影响不会撤销。')}</p>
            {recoveryError ? <p role="alert">{recoveryError}</p> : null}
          </Modal>
          <Modal
            title={interfaceCopy('重命名会话')}
            open={editingTitle}
            confirmLoading={savingTitle}
            okText={interfaceCopy('保存名称')}
            cancelText={interfaceCopy('取消')}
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
                shownTitle.current = {
                  id: sessionId,
                  title: titleDraft.trim(),
                  historyRequested: true
                };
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
              aria-label={interfaceCopy('会话名称')}
              value={titleDraft}
              maxLength={200}
              onChange={(event) => setTitleDraft(event.target.value)}
            />
            {titleError ? <p role="alert">{titleError}</p> : null}
          </Modal>
          {highlightNotice ? (
            <div className="sess-hl-toast" role="status" key={highlightNotice.key}>
              <span>{highlightNotice.text}</span>
            </div>
          ) : null}
        </DocumentCollaborationSync>
      </FileOpenProvider>
    </FileEditingProvider>
  );
}
