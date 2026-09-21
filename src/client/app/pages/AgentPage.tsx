import { collaborationRequestFeedback } from './collaborationRequestFeedback';
import { useCollaborationResourceCounts } from './useCollaborationResourceCounts';
import { CollaborationResourceWorkspace } from './CollaborationResourceWorkspace';
import { getDesignSuiteState } from './dev/designSuiteState';
import { EntryModeControl, readEntryMode, type EntryMode } from '../components/EntryModeControl';
import { EntryContextControl } from '../components/EntryContextControl';
import { HomeScenarioShortcuts } from '../components/HomeScenarioShortcuts';
import { EntryPreparation } from '../components/EntryPreparation';
import { useEntryPreparation, type EntryPreparationState } from '../hooks/useEntryPreparation';
import { entryDraftKey, useEntryDraft } from '../hooks/useEntryDraft';
import {
  type EntryContextOption,
  type EntryContextRef,
  type EntryRoutingDecision
} from '@tlaic/shared/api';
import { App as AntdApp, Button, Dropdown, Input, Modal, Popover } from 'antd';
import {
  AudioLines,
  AtSign,
  BookOpen,
  Bot,
  Check,
  ChevronLeft,
  ChevronRight,
  Copy,
  Gauge,
  LoaderCircle,
  Mail,
  Pencil,
  Plus,
  Quote,
  Search,
  Trash2,
  ThumbsDown,
  ThumbsUp,
  UserRound,
  UsersRound,
  X
} from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode
} from 'react';
import { useTranslation } from 'react-i18next';
import { useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import { useAppFrame } from '../shells/AppFrame';
import type {
  CollaborationRunApprovalRequestView,
  CollaborationRunInputRequestView,
  AgentAttachmentView,
  CollaborationRunHistoryItemView,
  CollaborationRunLifecycleEvent,
  CollaborationRunStatus,
  CollaborationRunStepView,
  CollaborationRunUserInputView,
  CollaborationRunView,
  CollaborationRuntimeStatus,
  CollaborationSummaryView,
  CollaborationUsageView,
  CollaborationPurpose,
  MatterRunContextRequest,
  ModelParameterValue,
  ProvideCollaborationRunInputRequest,
  PluginCombinationView,
  AaasAgentView
} from '@tlaic/shared/api';
import {
  selectedRuntimeMode,
  type RuntimeModeView,
  collaborationRunsApi,
  collaborationsApi,
  mattersApi,
  type CollaborationInputReceipt,
  type CollaborationInputSource
} from '@tlaic/shared/api';
import type { OfficeModificationAnnotation, OfficeSelection } from '@tlaic/shared/api';
import {
  officeAgentEditMessage,
  officeAgentGrant,
  officeAgentGrants,
  visibleOfficeAgentMessage
} from '@tlaic/shared/agent';
import {
  AgentMessageContent,
  MessageFileCard,
  AskHumanHelpNestedReply,
  documentFormatOf,
  emptyGreeting,
  isAskHumanHelpReply,
  isPreviewableFormat,
  OfficeConversationReview,
  OfficePreviewDock,
  OfficeDocumentReferenceProvider,
  useOfficePreview
} from '@tlaic/shared/agent';
import { useAuth, useAuthChallenge } from '@tlaic/shared/auth';
import { resolveModelParameterProfile } from '@tlaic/shared/modelParameters';
import { GuestAccessEmpty } from '../guestAccess';
import {
  AgentInputComposer,
  AGENT_COMPOSER_MAX_ATTACHMENT_BYTES,
  ATTACHMENT_ONLY_MESSAGE,
  composerAttachmentKind,
  composerAttachmentPreviewUrl,
  formatAttachmentSize,
  attachmentTypeBadge,
  isImageComposerAttachment,
  useResponsiveModalWidth,
  visibleComposerMessage,
  ComposerTaggedContent,
  composerAgentToken,
  expandComposerTaggedPrompt,
  extractComposerTaggedPrompt,
  removeComposerModeTags,
  copyTextToClipboard,
  type AgentInputComposerAttachment,
  type AgentInputComposerCommand,
  type AgentInputComposerContentReference
} from '@tlaic/shared/ui';
import {
  useAaasAgents,
  useRuntimeModes,
  useAgentAttachment,
  useCollaborationUsage,
  useCancelCollaborationRun,
  usePauseCollaborationRun,
  useContinueCollaborationRun,
  useResumeCollaborationRun,
  useRetryCollaborationRun,
  useSendCollaborationMessage,
  useSelfAgentGrants,
  useSelfExecutionModels,
  useUsers,
  useCollaborationRun,
  useCollaborationRuntimeStatus,
  useCollaborationState,
  useCollaborationRuns,
  useCollaborationCollaborators,
  useCollaborationMemory,
  useCollaborationMatterContext,
  useCollaborationMessageAssignments,
  useAssignMatterMessages,
  useCompactCollaborationContext,
  useDecideCollaborationRunApproval,
  useProvideCollaborationRunInput,
  useUploadAgentAttachment
} from '@tlaic/shared/hooks';
import { agentCollaborationPath, agentHomePath } from './agentCollaborationRoute';
import {
  collaborationPurposeHomePath,
  collaborationPurposeLabel,
  collaborationPurposePath,
  parseCollaborationPurpose
} from './collaborationPurpose';
import { AgentApprovalCard } from './AgentApprovalCard';
import { CollaborationInteractionMessage } from './CollaborationInteractionMessage';
import { CollaborationMessageMatter } from './collaborationMessageMatter';
import type { CollaborationInteractionItem } from './collaborationMessageTimeline';
import { CollaborationAutomationCreateModal } from './CollaborationAutomationCreateModal';
import { pendingAutomationReview, type AutomationReview } from './collaborationAutomationRecovery';
import { CollaborationAutomationSuggestionBar } from './CollaborationAutomationSuggestionBar';
import { CollaborationOverview } from './CollaborationOverview';
import { CollaborationWorkspaceRail } from './CollaborationWorkspaceRail';
import { useCollaborationWorkspaceViewport } from './useCollaborationWorkspaceViewport';
import {
  collaborationTranscriptRevision,
  useCollaborationTranscriptScroll
} from './useCollaborationTranscriptScroll';
import { CollaborationHomeContinuation } from './CollaborationHomeContinuation';
import { CollaborationHistoryLoadingBar } from './CollaborationHistoryLoadingBar';
import {
  collaborationInputQuestionTitle,
  collaborationWorkspaceReferences
} from './collaborationOverviewModel';
import { jumpToInteraction } from './PendingInteractionBar';
import { openCollaborationTranscriptDetails } from './collaborationTranscriptNavigation';
import {
  MeetingTranscriptionController,
  formatMeetingClock,
  meetingBatchRunMessages,
  meetingDeliveryMaxAttempts,
  meetingDeliveryRetryDelay,
  meetingFinalRunMessages,
  meetingMessagePresentation,
  withMeetingInstructions,
  type MeetingRunMessages,
  type MeetingTranscriptSegment,
  type MeetingTranscriptionSnapshot
} from './meetingTranscription';
import {
  CollaborationRunMessages,
  collaborationAssistantReferences,
  collaborationAssistantSearchItems,
  collaborationRunUserInputSearchItems
} from './CollaborationRunMessages';
import { collaborationRunIsWaitingForEvent } from './CollaborationEventWait';
import {
  groupCollaborationHumanHelpTurns,
  shouldAbsorbHumanHelpPrompt
} from './collaborationHumanHelpThread';
import { CollaborationCopyModal } from './CollaborationCopyModal';
import { CollaborationPluginModal } from './CollaborationPluginModal';
import {
  CollaborationAbilityWorkspace,
  CollaborationMaterialWorkspace
} from './collaborationKnowledgeWorkspaces';
import { CollaborationMatterWorkspace } from './collaborationMatterWorkspace';
import { CollaborationMemberWorkspace } from './collaborationMemberWorkspace';
import type { CollaborationMemberDisplay } from './collaborationMemberModel';
import { WorkComponentHost } from './WorkComponentHost';
import {
  isCurrentMatterSelection,
  prepareMatterRunSelection,
  readWorkingMatterSelection,
  saveWorkingMatterSelection,
  workingMatterSelectionKey
} from './matterRunSelection';
import { PluginCombinationModal, normalizeCombination } from './PluginCombinationModal';
import {
  collaborationScenarios,
  fillScenarioPrompt,
  type CollaborationScenario
} from './collaborationScenarios';
import {
  buildAgentMessageInput,
  extractApprovalRequest,
  extractInputRequests,
  type ComposerParticipant,
  type ComposerMessageReference
} from './agentComposerContext';
import {
  collectCollaborationSideItems,
  type CollaborationReferenceItem
} from './collaborationSideItems';
import { listVisibleCollaborators } from './collaborationSideRail';
import { isCollaborationVisibleAgent } from './collaborationAgentCatalog';
import {
  groupCollaborationsByParticipation,
  groupCollaborationsByTime,
  type CollaborationHistoryGroupMode
} from './collaborationHistoryGroups';
import { CollaborationHistoryGroupMenu } from './collaborationHistoryGroupMenu';
import {
  collaborationPermissionLabels,
  useCollaborationDefaults,
  type CollaborationPermissionMode as PermissionMode,
  type CollaborationSpeedMode as SpeedMode,
  type CollaborationThinkingMode as ThinkingMode
} from './collaborationDefaults';
import { CollaborationAvatar } from './collaborationAvatar';
import { CollaborationTitle } from './CollaborationTitle';
import {
  CollaborationWorkspaceHeader,
  type CollaborationHeaderOverlay,
  type CollaborationWorkspaceView
} from './collaborationWorkspaceHeader';
import {
  collectCollaborationWorkspaceSearchItems,
  type CollaborationWorkspaceSearchItem
} from './collaborationWorkspaceSearch';
import {
  CollaborationArtifactExplorer,
  CollaborationCitationProcess,
  CollaborationMemoryWorkspace
} from './collaborationWorkspaceViews';
import { isOfficeDocumentArtifact } from './collaborationArtifactModel';
import { readAgentMentionNavigationState } from '../agentLaunchNavigation';
import {
  collaborationAutomationCandidates,
  collaborationAutomationIdempotencyKey
} from './collaborationAutomationSuggestion';
import './AgentPage.css';
import { knowledgeSelectionGrant } from '@tlaic/shared/api';
import { KnowledgeSourcePicker } from './knowledge/KnowledgeSourcePicker';
import './AgentDocumentLayout.css';
import './CollaborationExperience.css';
import './CollaborationTranscriptCards.css';
import './CollaborationWorkspaceSurface.css';
import { useDocumentSplit } from './useDocumentSplit';
import { CollaborationThemeProvider } from './CollaborationThemeProvider';
import { CollaborationHomeCompanion, CollaborationSignature } from './CollaborationHomeCompanion';

interface OfficeEditReferenceDraft {
  id: string;
  selection: OfficeSelection;
  annotations: OfficeModificationAnnotation[];
}

function officeEditReferenceId(selection: OfficeSelection): string {
  return `office:${JSON.stringify(officeAgentGrant(selection))}`;
}

function readLaunchFiles(value: unknown): File[] | undefined {
  if (!value || typeof value !== 'object') return undefined;
  const files = (value as { files?: unknown }).files;
  if (!Array.isArray(files) || files.length === 0 || !files.every((item) => item instanceof File)) {
    return undefined;
  }
  return files;
}

function readLaunchParticipants(value: unknown): ComposerParticipant[] {
  if (!value || typeof value !== 'object') return [];
  const participants = (value as { participants?: unknown }).participants;
  if (!Array.isArray(participants)) return [];
  return participants.filter((item): item is ComposerParticipant =>
    Boolean(
      item &&
      item.kind === 'agent' &&
      typeof item.id === 'string' &&
      item.id.trim() &&
      typeof item.name === 'string'
    )
  );
}

function readPluginCombinationNavigationState(value: unknown): PluginCombinationView | undefined {
  if (!value || typeof value !== 'object') return undefined;
  const candidate = (value as { pluginCombination?: unknown }).pluginCombination;
  if (!candidate || typeof candidate !== 'object') return undefined;
  const combination = candidate as Partial<PluginCombinationView>;
  if (
    !Array.isArray(combination.collaborationPluginIds) ||
    !Array.isArray(combination.agentOverrides)
  ) {
    return undefined;
  }
  const collaborationPluginIds = combination.collaborationPluginIds.filter(
    (item): item is string => typeof item === 'string'
  );
  const agentOverrides = combination.agentOverrides.flatMap((item) => {
    if (!item || typeof item !== 'object') return [];
    const override = item as Partial<PluginCombinationView['agentOverrides'][number]>;
    if (
      typeof override.agentId !== 'string' ||
      !Array.isArray(override.addPluginIds) ||
      !Array.isArray(override.excludePluginIds)
    ) {
      return [];
    }
    return [
      {
        agentId: override.agentId,
        addPluginIds: override.addPluginIds.filter(
          (pluginId): pluginId is string => typeof pluginId === 'string'
        ),
        excludePluginIds: override.excludePluginIds.filter(
          (pluginId): pluginId is string => typeof pluginId === 'string'
        )
      }
    ];
  });
  return normalizeCombination({ collaborationPluginIds, agentOverrides });
}

export interface AgentPageQuickAction {
  id: string;
  title: string;
  description: string;
  prompt: string;
  icon: LucideIcon;
  tone: 'strategy' | 'supply' | 'production' | 'safety' | 'workforce' | 'quality';
}

export interface AgentPageExperience {
  purpose: Exclude<CollaborationPurpose, 'general'>;
  label: string;
  greeting: string;
  description: string;
  quickActions: AgentPageQuickAction[];
  composerPlaceholder: string;
}

interface CollaboratorPickerOption {
  key: string;
  id: string;
  type: 'human' | 'agent' | 'service';
  name: string;
  detail: string;
}

interface AgentPageProps {
  initialPrompt?: string;
  routeCollaborationId?: string;
  experience?: AgentPageExperience;
  /** Pins the conversation to one Agent when the route carries no explicit id. */
  preferredAgentId?: string;
}

interface WorkspaceCollaboration {
  id: string;
  title: string;
  generatedTitle?: string;
  prompt: string;
  activeRunId?: string;
  status: CollaborationRunStatus | 'launching' | 'idle' | 'unconfirmed';
  waitingForEvent?: boolean;
  /** Durable grouping key for this collaboration and its follow-up runs. */
  collaborationId: string;
  purpose: CollaborationPurpose;
  createStreaming?: boolean;
  streamedSnapshot?: CollaborationRunView;
  attachments?: AgentAttachmentView[];
  knowledgeBaseIds?: string[];
  createdAt?: string;
  updatedAt?: string;
  createdByUserId?: string;
  participation?: 'initiated' | 'participated';
}

interface CollaborationAutomationSuggestionState {
  runId: string;
  collaborationTitle: string;
  candidates: string[];
}

interface SubmitRunOptions {
  /** Exact content rendered in the user bubble when model instructions differ. */
  userMessage?: string;
  /** Ready artifacts associated with this turn without consuming composer state. */
  attachments?: AgentAttachmentView[];
  /** Submit a background turn while preserving the user's draft and selections. */
  preserveComposer?: boolean;
  source?: CollaborationInputSource;
  /** Exact governed Agent binding for an explicit product action. */
  agentId?: string;
  /** Optional super-entry plan reference selected by previous draft/confirm flow. */
  planRef?: {
    planId: string;
    planRevision: number;
    digest?: string;
  };
}

interface ComposerCommandProcessRow {
  id: string;
  verb: string;
  object: string;
  status: 'running' | 'succeeded' | 'failed';
  outcome?: string;
}

interface ComposerCommandTurnView {
  id: string;
  collaborationId: string;
  content: string;
  process: ComposerCommandProcessRow[];
}

interface CollaborationUserMessageLocatorItem {
  id: string;
  content: string;
}

const MAX_ATTACHMENTS_PER_MESSAGE = 8;
const USER_MESSAGE_ATTACHMENT_PREVIEW_LIMIT = 4;

function runAllowsAction(
  run: CollaborationRunView | undefined,
  action: 'pause' | 'continue' | 'cancel' | 'retry' | 'resume'
): boolean {
  const allowedActions = run?.presentation?.allowedActions;
  return Array.isArray(allowedActions) && allowedActions.includes(action);
}

export default function AgentPage(props: AgentPageProps) {
  return (
    <CollaborationThemeProvider enabled={!props.experience}>
      <AgentPageContent {...props} />
    </CollaborationThemeProvider>
  );
}

function AgentPageContent({
  initialPrompt,
  routeCollaborationId,
  experience,
  preferredAgentId
}: AgentPageProps = {}) {
  const navigate = useNavigate();
  const location = useLocation();
  const [searchParams] = useSearchParams();
  const routeCid = routeCollaborationId ?? (searchParams.get('cid')?.trim() || undefined);
  const currentPurpose = experience?.purpose ?? 'general';
  const directAgentId = searchParams.get('id')?.trim() || preferredAgentId?.trim() || undefined;
  const { message, modal } = AntdApp.useApp();
  const { t } = useTranslation();
  const { status: authStatus, user: authUser } = useAuth();
  const { requestLogin } = useAuthChallenge();
  const collaboratorModalWidth = useResponsiveModalWidth('72vw');
  const attachmentPreviewModalWidth = useResponsiveModalWidth('54vw');
  const signedIn = authStatus === 'authenticated';
  const appFrame = useAppFrame();
  const composerInputRef = useRef<HTMLTextAreaElement>(null);
  const creatingCollaborationKeyRef = useRef<string | undefined>(undefined);
  const admissionIdentityRef = useRef<{ fingerprint: string; requestKey: string } | undefined>(
    undefined
  );
  const messageSubmissionRef = useRef(false);
  const grants = useSelfAgentGrants(undefined, { enabled: signedIn });
  const models = useSelfExecutionModels({ enabled: signedIn, includePersonalProviders: true });
  const collaborationHistory = useCollaborationRuns(20, directAgentId, { enabled: signedIn });
  const collaborationChannelStatus = useCollaborationRuntimeStatus(signedIn);
  const cancelRun = useCancelCollaborationRun();
  const pauseRun = usePauseCollaborationRun();
  const continueRun = useContinueCollaborationRun();
  const resumeRun = useResumeCollaborationRun();
  const retryRun = useRetryCollaborationRun();
  const [collaborations, setCollaborations] = useState<WorkspaceCollaboration[]>([]);
  const [activeCollaborationKey, setActiveCollaborationKey] = useState<string>();
  const [historyGroupMode, setHistoryGroupMode] = useState<CollaborationHistoryGroupMode>('time');
  const [historyExtraPages, setHistoryExtraPages] = useState<CollaborationSummaryView[]>([]);
  const [historyHasMore, setHistoryHasMore] = useState(false);
  const [historyLoadingMore, setHistoryLoadingMore] = useState(false);
  const routePrompt = initialPrompt?.trim() || searchParams.get('prompt')?.trim() || '';
  const [inputValue, setInputValue] = useState(() => {
    const mention = readAgentMentionNavigationState(location.state);
    if (!mention?.name.trim()) return routePrompt;
    const tagged = `${composerAgentToken(mention.name)} `;
    return routePrompt ? `${tagged}${routePrompt}` : tagged;
  });
  const [collaborationDefaults] = useCollaborationDefaults();
  const [permission, setPermission] = useState<PermissionMode>(collaborationDefaults.permission);
  const runtimeModeCatalog = useRuntimeModes(signedIn);
  const [draftRuntimeMode, setDraftRuntimeMode] = useState<RuntimeModeView>();
  const typedRuntimeMode = expandComposerTaggedPrompt(inputValue).mode;
  const resolvedRuntimeMode = selectedRuntimeMode(
    runtimeModeCatalog.data,
    draftRuntimeMode,
    typedRuntimeMode
  );
  const [modelId, setModelId] = useState(collaborationDefaults.modelId);
  const composerModelId = signedIn ? modelId : 'auto';
  const selectedModelParameterProfile = useMemo(() => {
    const selected = (models.data ?? []).find(
      (model) => (model.modelCatalogId || model.modelId) === composerModelId
    );
    return resolveModelParameterProfile(selected?.protocolCapabilities, selected?.nativeProtocols);
  }, [composerModelId, models.data]);
  const [thinking, setThinking] = useState<ThinkingMode>(collaborationDefaults.thinking);
  const [speed, setSpeed] = useState<SpeedMode>(collaborationDefaults.speed);
  const [modelParameters, setModelParameters] = useState<Record<string, ModelParameterValue>>({});
  const effectiveModelParameters = useMemo(() => {
    const values: Record<string, ModelParameterValue> = {};
    for (const control of selectedModelParameterProfile?.controls ?? []) {
      if (control.default !== undefined) values[control.id] = control.default;
      if (control.default === undefined && control.id === 'reasoning.effort') {
        values[control.id] = thinking === 'standard' ? 'medium' : thinking;
      }
      if (control.default === undefined && control.id === 'execution.speed') {
        values[control.id] = speed;
      }
      if (modelParameters[control.id] !== undefined) {
        values[control.id] = modelParameters[control.id];
      }
    }
    return values;
  }, [modelParameters, selectedModelParameterProfile?.controls, speed, thinking]);
  const composerPreferenceRestoreRef = useRef<{
    scope?: string;
    restored: boolean;
    edited: Set<'model' | 'thinking' | 'speed' | 'parameters'>;
  }>({ restored: false, edited: new Set() });
  const initialPluginCombinationRef = useRef(readPluginCombinationNavigationState(location.state));
  const initialLaunchFilesRef = useRef(readLaunchFiles(location.state));
  const sendOnArrivalRef = useRef(
    (location.state as { sendOnArrival?: boolean } | null)?.sendOnArrival === true
  );
  const [launchFilesReady, setLaunchFilesReady] = useState(!initialLaunchFilesRef.current?.length);
  const [designArtifactCount, setDesignArtifactCount] = useState(
    () => Number(new URLSearchParams(location.search).get('designData')) || 0
  );
  const [designCombination, setDesignCombination] = useState<PluginCombinationView>({
    collaborationPluginIds: [1, 4, 6, 11, 12, 17, 19, 23].map(
      (index) => `design-capability-${index}`
    ),
    agentOverrides: []
  });
  const [pluginCombination, setPluginCombination] = useState<PluginCombinationView>(
    () =>
      initialPluginCombinationRef.current ?? {
        collaborationPluginIds: collaborationDefaults.pluginIds,
        agentOverrides: []
      }
  );
  const [pluginComposerOpen, setPluginComposerOpen] = useState(false);
  const [capabilityMode, setCapabilityMode] = useState<'auto' | 'manual'>('auto');
  const [entryMode, setEntryMode] = useState<EntryMode>(() => {
    return readEntryMode(searchParams.get('contextPolicy'));
  });
  const [entryContext, setEntryContext] = useState<EntryContextOption[]>(() => {
    const refs = (location.state as { entryContext?: EntryContextOption[] } | null)?.entryContext;
    return Array.isArray(refs)
      ? refs
          .filter(
            (ref) =>
              ref && ['matter', 'collaboration'].includes(ref.kind) && typeof ref.id === 'string'
          )
          .slice(0, 8)
      : [];
  });
  const [entryContextOpen, setEntryContextOpen] = useState(false);
  const [entryResolving, setEntryResolving] = useState(false);
  const [entryAdmission, setEntryAdmission] = useState<EntryPreparationState>();
  const {
    state: entryPreparationState,
    prepare: prepareEntry,
    choose: chooseEntry
  } = useEntryPreparation();
  useEffect(() => () => chooseEntry('cancel'), [location.key, chooseEntry]);
  const entryResolvingRef = useRef(false);
  const entryResolutionRef = useRef<
    | {
        fingerprint: string;
        key: string;
        decision?: EntryRoutingDecision;
        collaborationId?: string;
      }
    | undefined
  >(undefined);
  const lastScenarioPromptRef = useRef<string | undefined>(undefined);
  const [meetingReady, setMeetingReady] = useState(false);
  const [runtimePluginCount, setRuntimePluginCount] = useState<number>();
  const [attachments, setAttachments] = useState<AgentInputComposerAttachment[]>([]);
  const [knowledgeBaseIds, setKnowledgeBaseIds] = useState<string[]>(() =>
    [...new Set(searchParams.getAll('knowledge').filter(Boolean))].slice(0, 8)
  );
  const [knowledgePickerOpen, setKnowledgePickerOpen] = useState(false);
  const [attachmentPreviewUrls, setAttachmentPreviewUrls] = useState<Record<string, string>>({});
  const [previewTarget, setPreviewTarget] = useState<CollaborationReferenceItem>();
  const [workspaceWide, setWorkspaceWide] = useState(false);
  const [workspaceWidth, setWorkspaceWidth] = useState<number>();
  const [workspaceExplicitOpen, setWorkspaceExplicitOpen] = useState(false);
  const [workspaceView, setWorkspaceView] = useState<CollaborationWorkspaceView>('messages');
  const [matterDetailSelection, setMatterDetailSelection] = useState<{
    collaborationId: string;
    matterId: string;
  }>();
  const matterPreparationRef = useRef(false);
  const [matterRunSelection, setMatterRunSelection] = useState<{
    collaborationId: string;
    context?: MatterRunContextRequest;
  }>();
  const [headerOverlay, setHeaderOverlay] = useState<CollaborationHeaderOverlay | null>(null);
  const [pendingMessageLocate, setPendingMessageLocate] = useState<{
    kind: 'userMessage' | 'agentMessage';
    id: string;
  }>();
  const [collaborationSettingsOpen, setCollaborationSettingsOpen] = useState(false);
  const [copyTarget, setCopyTarget] = useState<WorkspaceCollaboration | null>(null);
  const [automationSuggestion, setAutomationSuggestion] =
    useState<CollaborationAutomationSuggestionState>();
  const [automationSuggestionIndex, setAutomationSuggestionIndex] = useState(0);
  const [automationDraft, setAutomationDraft] = useState<AutomationReview>();
  const automationRunsObservedActiveRef = useRef(new Set<string>());
  const automationRunsPromptedRef = useRef(new Set<string>());
  const initialMentionAgentRef = useRef(readAgentMentionNavigationState(location.state));
  const [selectedParticipants, setSelectedParticipants] = useState<ComposerParticipant[]>(() => {
    const participants = readLaunchParticipants(location.state);
    if (participants.length) return participants;
    const agent = initialMentionAgentRef.current;
    return agent
      ? [{ id: agent.id, kind: 'agent', name: agent.name, description: agent.subtitle }]
      : [];
  });
  const [messageReferences, setMessageReferences] = useState<ComposerMessageReference[]>([]);
  const [localRunHistory, setLocalRunHistory] = useState<
    Record<string, CollaborationRunHistoryItemView[]>
  >({});
  const [composerCommandTurns, setComposerCommandTurns] = useState<ComposerCommandTurnView[]>([]);
  const [activeUserMessageId, setActiveUserMessageId] = useState<string>();
  const [lifecycleEvents, setLifecycleEvents] = useState<CollaborationRunLifecycleEvent[]>([]);
  const [inputDrafts, setInputDrafts] = useState<Record<string, string>>({});
  const [inputSubmissionId, setInputSubmissionId] = useState<string>();
  const inputSubmissionRef = useRef(false);
  const [inputSubmissionErrors, setInputSubmissionErrors] = useState<Record<string, string>>({});
  const [approvalSubmissionError, setApprovalSubmissionError] = useState<{
    id: string;
    message: string;
  }>();
  const approvalSubmissionRef = useRef(false);
  // The composer selects collaborators only. Runtime plugins are managed
  // through the server-owned execution plugin catalog after admission.
  const agentsQuery = useAaasAgents(undefined, { enabled: signedIn });
  const [collaboratorPickerOpen, setCollaboratorPickerOpen] = useState(false);
  const [collaboratorPickerKind, setCollaboratorPickerKind] = useState<'all' | 'agent'>('all');
  const [collaboratorSearch, setCollaboratorSearch] = useState('');
  const [pendingCollaboratorKeys, setPendingCollaboratorKeys] = useState<string[]>([]);
  const [candidateSelection, setCandidateSelection] = useState<string[]>([]);
  const [pendingSelection, setPendingSelection] = useState<string[]>([]);
  const [addingCollaborator, setAddingCollaborator] = useState(false);
  const [removingCollaboratorId, setRemovingCollaboratorId] = useState<string>();
  const usersQuery = useUsers({
    enabled: signedIn && (collaboratorPickerOpen || workspaceView === 'members')
  });
  const decideApproval = useDecideCollaborationRunApproval();
  const provideInput = useProvideCollaborationRunInput();
  const compactContext = useCompactCollaborationContext();
  const uploadAttachment = useUploadAgentAttachment();
  const previewAttachment = previewTarget?.attachment;
  const attachmentPreviewQuery = useAgentAttachment(previewAttachment?.id, {
    enabled: signedIn && Boolean(previewAttachment?.id)
  });
  const previewAttachmentState =
    previewAttachment && attachmentPreviewQuery.data?.id === previewAttachment.id
      ? attachmentPreviewQuery.data
      : previewAttachment;
  const previewHasNoExtractedText =
    previewAttachmentState?.status === 'partial' &&
    previewAttachmentState.extractedCharacters === 0;
  const referencePreviewContent =
    (!previewHasNoExtractedText &&
    previewAttachment &&
    attachmentPreviewQuery.data?.id === previewAttachment.id
      ? attachmentPreviewQuery.data.content
      : undefined) ||
    (!previewHasNoExtractedText ? previewTarget?.content : undefined) ||
    '';
  const referencePreviewIsFilePlaceholder = Boolean(
    previewAttachment &&
    referencePreviewContent.trim() === `[file attachment: ${previewAttachment.name}]`
  );
  const catalogAgents = useMemo(() => {
    const selectedAgentIds = new Set(
      selectedParticipants.filter((item) => item.kind === 'agent').map((item) => item.id)
    );
    if (directAgentId) selectedAgentIds.add(directAgentId);
    return (agentsQuery.data ?? [])
      .filter((agent) =>
        isCollaborationVisibleAgent(agent, { userId: authUser?.id, selectedAgentIds })
      )
      .map((agent) => ({
        id: agent.id,
        name: agent.name,
        description: agent.subtitle || agent.description
      }));
  }, [agentsQuery.data, authUser?.id, directAgentId, selectedParticipants]);
  const agentNamesById = useMemo(() => {
    const names = new Map<string, string>();
    for (const agent of agentsQuery.data ?? []) {
      const name = agent.name?.trim();
      if (!name) continue;
      for (const identity of [
        agent.id,
        agent.tenantAgentId,
        agent.agentDefinitionId,
        agent.agentReleaseId,
        agent.key
      ]) {
        const normalized = identity?.trim();
        if (normalized) names.set(normalized, name);
      }
    }
    for (const participant of selectedParticipants) {
      if (participant.kind === 'agent' && participant.id.trim() && participant.name.trim()) {
        names.set(participant.id.trim(), participant.name.trim());
      }
    }
    return names;
  }, [agentsQuery.data, selectedParticipants]);
  const memberAgentsById = useMemo(() => {
    const entries = new Map<string, AaasAgentView>();
    for (const agent of agentsQuery.data ?? []) {
      for (const identity of [
        agent.id,
        agent.tenantAgentId,
        agent.agentDefinitionId,
        agent.agentReleaseId,
        agent.key
      ]) {
        const normalized = identity?.trim();
        if (normalized && !entries.has(normalized)) entries.set(normalized, agent);
      }
    }
    return entries;
  }, [agentsQuery.data]);
  const directGrant = useMemo(
    () =>
      directAgentId
        ? (grants.data ?? []).find(
            (item) => item.grant.grantId === directAgentId || item.grant.agentId === directAgentId
          )
        : undefined,
    [directAgentId, grants.data]
  );
  const directAgent = useMemo<ComposerParticipant | undefined>(() => {
    if (!directAgentId) return undefined;
    const catalogAgent = catalogAgents.find((agent) => agent.id === directAgentId);
    return {
      id: directAgentId,
      kind: 'agent',
      name:
        catalogAgent?.name ||
        directGrant?.grant.displayName ||
        directGrant?.release.name ||
        '指定智能体',
      description: catalogAgent?.description || directGrant?.release.description
    };
  }, [catalogAgents, directAgentId, directGrant]);
  const directAgentTargetId = directGrant?.grant.agentId || directAgentId;
  const startRun = useSendCollaborationMessage(undefined, {
    onLifecycle: (event) => {
      setLifecycleEvents((current) => mergeLifecycleEvents(current, event));
    },
    onRun: (streamed) => {
      const collaborationKey = creatingCollaborationKeyRef.current;
      if (!collaborationKey) return;
      // A durable stream receipt is also admission, even if the HTTP stream
      // remains open. Start observation immediately so reconnect can recover it.
      if (streamed.runId && streamed.collaborationId) {
        setActiveCollaborationKey(collaborationKey);
        setEntryAdmission(undefined);
      }
      setCollaborations((current) =>
        current.map((collaboration) =>
          collaboration.id === collaborationKey
            ? {
                ...collaboration,
                activeRunId: streamed.runId,
                status: streamed.status,
                waitingForEvent: collaborationRunIsWaitingForEvent(streamed),
                createStreaming: streamed.presentation.lifecycle !== 'terminal',
                streamedSnapshot: streamed
              }
            : collaboration
        )
      );
    }
  });
  const [optimisticRunUserInputs, setOptimisticRunUserInputs] = useState<
    Record<string, CollaborationRunUserInputView[]>
  >({});
  const rememberRunUserInput = useCallback(
    (
      receipt: CollaborationInputReceipt,
      content: string,
      source: CollaborationInputSource,
      attachments?: AgentAttachmentView[]
    ) => {
      if (receipt.delivery !== 'next_step' && receipt.requestedMode !== 'auto') return;
      const runId = receipt.targetRunId || receipt.sourceRunId;
      const input: CollaborationRunUserInputView = {
        id: receipt.inputId,
        content,
        source,
        ...(attachments?.length ? { attachments } : {}),
        createdAt: receipt.createdAt ?? new Date().toISOString()
      };
      setOptimisticRunUserInputs((current) => {
        const existing = current[runId] ?? [];
        if (existing.some((item) => item.id === input.id)) return current;
        return { ...current, [runId]: [...existing, input].slice(-256) };
      });
    },
    []
  );
  const activeCollaboration = collaborations.find(
    (collaboration) =>
      collaboration.id === activeCollaborationKey &&
      (!routeCid || collaboration.collaborationId === routeCid)
  );
  const activeCollaborationId = routeCid || activeCollaboration?.collaborationId;
  const clearEntryDraft = useEntryDraft({
    scope:
      authUser?.tenantId && authUser.id ? entryDraftKey(authUser.tenantId, authUser.id) : undefined,
    enabled:
      signedIn && !activeCollaborationId && !matterRunSelection && !experience && !directAgentId,
    navigationInput: Boolean(
      routePrompt ||
      searchParams.has('contextPolicy') ||
      searchParams.has('knowledge') ||
      location.state
    ),
    value: {
      mode: entryMode,
      text: inputValue,
      references: entryContext,
      knowledgeIds: knowledgeBaseIds,
      attachments
    },
    restore: (draft) => {
      setEntryMode(draft.mode);
      setInputValue(draft.text);
      setEntryContext(draft.references);
      setKnowledgeBaseIds(draft.knowledgeIds);
      setAttachments(draft.attachments ?? []);
    }
  });
  const selectedMatterContext =
    matterRunSelection?.collaborationId === activeCollaborationId
      ? matterRunSelection?.context
      : undefined;
  const selectedMatterQuery = useCollaborationMatterContext(activeCollaborationId, {
    enabled: signedIn && Boolean(activeCollaborationId)
  });
  const messageAssignmentsQuery = useCollaborationMessageAssignments(activeCollaborationId, {
    enabled: signedIn && Boolean(activeCollaborationId)
  });
  const assignMessages = useAssignMatterMessages();
  const selectedMatter = selectedMatterQuery.data?.matters.find(
    (item) => item.matter.matterId === selectedMatterContext?.matterId
  )?.matter;
  const matterSelectionStale = Boolean(
    selectedMatterContext &&
    (selectedMatterQuery.error || !isCurrentMatterSelection(selectedMatterContext, selectedMatter))
  );
  useEffect(() => {
    setMatterDetailSelection((current) =>
      current && current.collaborationId === activeCollaborationId ? current : undefined
    );
    const key = workingMatterSelectionKey(authUser?.id, activeCollaborationId, authUser?.tenantId);
    const context = readWorkingMatterSelection(key);
    let cleared = false;
    try {
      cleared = sessionStorage.getItem(key) === 'null';
    } catch {
      /* Server selection remains available. */
    }
    setMatterRunSelection(
      (context || cleared) && activeCollaborationId
        ? { collaborationId: activeCollaborationId, context }
        : undefined
    );
  }, [activeCollaborationId, authUser?.id, authUser?.tenantId]);
  function changeWorkingMatter(context: MatterRunContextRequest | undefined) {
    if (!activeCollaborationId) return;
    saveWorkingMatter(activeCollaborationId, context);
  }
  function saveWorkingMatter(
    collaborationId: string,
    context: MatterRunContextRequest | undefined
  ) {
    const key = workingMatterSelectionKey(authUser?.id, collaborationId, authUser?.tenantId);
    try {
      sessionStorage.setItem(key, JSON.stringify(context ?? null));
    } catch {
      void message.warning('当前浏览器无法保存工作事项选择，刷新后需要重新选择。');
    }
    setMatterRunSelection({ collaborationId, context });
  }
  const collaborationCollaborators = useCollaborationCollaborators(activeCollaborationId, {
    enabled: signedIn && Boolean(activeCollaborationId)
  });
  const collaborationMemory = useCollaborationMemory(activeCollaborationId, {
    enabled: signedIn && Boolean(activeCollaborationId)
  });
  const memoryLifecycleRefreshRef = useRef({ collaborationId: '', sequence: 0 });
  useEffect(() => {
    const collaborationId = activeCollaborationId ?? '';
    if (memoryLifecycleRefreshRef.current.collaborationId !== collaborationId) {
      memoryLifecycleRefreshRef.current = { collaborationId, sequence: 0 };
    }
    const latest = lifecycleEvents
      .filter(
        (event) =>
          event.stage === 'completed' &&
          event.memory.status === 'updated' &&
          event.sequence > memoryLifecycleRefreshRef.current.sequence
      )
      .at(-1);
    if (!collaborationId || !latest) return;
    memoryLifecycleRefreshRef.current.sequence = latest.sequence;
    void collaborationMemory.refetch();
  }, [activeCollaborationId, collaborationMemory.refetch, lifecycleEvents]);
  const composerAgents = useMemo(() => {
    const selectedAgentIds = new Set(
      selectedParticipants.filter((item) => item.kind === 'agent').map((item) => item.id)
    );
    if (directAgentId) selectedAgentIds.add(directAgentId);
    for (const item of collaborationCollaborators.data?.data ?? []) {
      if (
        item.principal.type === 'agent' &&
        (item.status === 'active' || item.status === 'invited')
      ) {
        selectedAgentIds.add(item.principal.id);
      }
    }
    return (agentsQuery.data ?? [])
      .filter((agent) =>
        isCollaborationVisibleAgent(agent, { userId: authUser?.id, selectedAgentIds })
      )
      .map((agent) => ({
        id: agent.id,
        name: agent.name,
        description: agent.subtitle || agent.description
      }));
  }, [
    agentsQuery.data,
    authUser?.id,
    collaborationCollaborators.data?.data,
    directAgentId,
    selectedParticipants
  ]);

  const collaboratorOptions = useMemo(() => {
    const existing = new Set(
      (collaborationCollaborators.data?.data ?? [])
        .filter((item) => item.status === 'active' || item.status === 'invited')
        .map((item) => `${item.principal.type}:${item.principal.id}`)
    );
    const humans =
      collaboratorPickerKind === 'agent'
        ? []
        : (usersQuery.data ?? [])
            .filter(
              (user) =>
                user.status === 'active' &&
                user.id !== authUser?.id &&
                !existing.has(`human:${user.id}`)
            )
            .map((user) => ({
              key: `human:${user.id}`,
              id: user.id,
              type: 'human' as const,
              name: user.displayName || user.email,
              detail: user.email
            }));
    const agents = (agentsQuery.data ?? [])
      .filter(
        (agent) =>
          isCollaborationVisibleAgent(agent, { userId: authUser?.id }) &&
          !existing.has(`agent:${agent.id}`)
      )
      .map((agent) => ({
        key: `agent:${agent.id}`,
        id: agent.id,
        type: 'agent' as const,
        name: agent.name,
        detail: agent.subtitle || agent.description || '可参与本次协作'
      }));
    return [...humans, ...agents];
  }, [
    agentsQuery.data,
    authUser?.id,
    collaboratorPickerKind,
    collaborationCollaborators.data?.data,
    usersQuery.data
  ]);

  const visibleCandidateOptions = useMemo(() => {
    const pending = new Set(pendingCollaboratorKeys);
    const keyword = collaboratorSearch.trim().toLocaleLowerCase();
    return collaboratorOptions.filter(
      (option) =>
        !pending.has(option.key) &&
        (!keyword ||
          option.name.toLocaleLowerCase().includes(keyword) ||
          option.detail.toLocaleLowerCase().includes(keyword))
    );
  }, [collaboratorOptions, collaboratorSearch, pendingCollaboratorKeys]);
  const pendingCollaboratorOptions = useMemo(() => {
    const pending = new Set(pendingCollaboratorKeys);
    return collaboratorOptions.filter((option) => pending.has(option.key));
  }, [collaboratorOptions, pendingCollaboratorKeys]);
  const existingCollaboratorOptions = useMemo(
    () =>
      (collaborationCollaborators.data?.data ?? [])
        .filter((item) => item.status === 'active')
        .map((item) => {
          const resolvedName =
            item.principal.type === 'human'
              ? usersQuery.data?.find((user) => user.id === item.principal.id)?.displayName
              : item.principal.type === 'agent'
                ? agentNamesById.get(item.principal.id)
                : undefined;
          return {
            key: `${item.principal.type}:${item.principal.id}`,
            id: item.principal.id,
            type: item.principal.type,
            name:
              !item.displayName || item.displayName === item.principal.id
                ? resolvedName || '协作者'
                : item.displayName,
            detail:
              item.principal.type === 'human'
                ? '人类成员'
                : item.principal.type === 'agent'
                  ? '智能体'
                  : '服务账号'
          };
        }),
    [agentNamesById, collaborationCollaborators.data?.data, usersQuery.data]
  );

  function openCollaboratorPicker(kind: 'all' | 'agent' = 'all') {
    if (!activeCollaborationId) return;
    setCollaboratorPickerKind(kind);
    setCollaboratorSearch('');
    setPendingCollaboratorKeys([]);
    setCandidateSelection([]);
    setPendingSelection([]);
    setCollaboratorPickerOpen(true);
  }

  function moveSelectedCollaboratorsRight() {
    setPendingCollaboratorKeys((current) => [...new Set([...current, ...candidateSelection])]);
    setCandidateSelection([]);
  }

  function moveSelectedCollaboratorsLeft() {
    const removed = new Set(pendingSelection);
    setPendingCollaboratorKeys((current) => current.filter((key) => !removed.has(key)));
    setPendingSelection([]);
  }

  async function addSelectedCollaborators() {
    if (!activeCollaborationId || !pendingCollaboratorOptions.length) return;
    setAddingCollaborator(true);
    try {
      const results = await Promise.allSettled(
        pendingCollaboratorOptions.map((selected) =>
          collaborationsApi.addCollaborator({
            collaborationId: activeCollaborationId,
            principalType: selected.type,
            principalId: selected.id,
            role: 'contributor',
            scope: 'collaboration'
          })
        )
      );
      const failedKeys = results.flatMap((result, index) =>
        result.status === 'rejected' ? [pendingCollaboratorOptions[index].key] : []
      );
      const successCount = results.length - failedKeys.length;
      void collaborationCollaborators.refetch();
      if (!failedKeys.length) {
        setCollaboratorPickerOpen(false);
        const invitedHumans = pendingCollaboratorOptions.filter(
          (item) => item.type === 'human'
        ).length;
        const addedAgents = pendingCollaboratorOptions.filter(
          (item) => item.type === 'agent'
        ).length;
        if (invitedHumans && !addedAgents) {
          message.success(`已向 ${invitedHumans} 位协作者发出邀请`);
        } else if (!invitedHumans && addedAgents) {
          message.success(`已添加 ${addedAgents} 位协作者`);
        } else {
          message.success(`已发出邀请，并添加 ${addedAgents} 位智能体`);
        }
      } else {
        setPendingCollaboratorKeys(failedKeys);
        setPendingSelection([]);
        if (successCount)
          message.warning(`${successCount} 位添加成功，${failedKeys.length} 位添加结果尚未确认`);
        else {
          const rejected = results.find((result) => result.status === 'rejected');
          message.warning(
            collaborationRequestFeedback(
              rejected?.reason,
              '添加协作者结果尚未确认，请刷新成员列表核对'
            )
          );
        }
      }
    } finally {
      setAddingCollaborator(false);
    }
  }
  const activeRunCollaborationId = activeCollaboration?.collaborationId;
  const activeRunIdentityRef = useRef<{
    collaborationId?: string;
    runId?: string;
    boundaryAt?: string;
  }>({});
  activeRunIdentityRef.current = {
    collaborationId: activeRunCollaborationId,
    runId: activeCollaboration?.activeRunId,
    boundaryAt: activeCollaboration?.streamedSnapshot?.createdAt ?? activeCollaboration?.updatedAt
  };
  const runQuery = useCollaborationRun(
    activeRunCollaborationId,
    activeCollaboration?.activeRunId,
    {
      // Once admission returns a durable Run id, keep both the
      // Collaboration subscription and the REST liveness safety net active.
      enabled: signedIn && Boolean(activeCollaboration?.activeRunId)
    },
    {
      onRun: (streamed) => {
        const active = activeRunIdentityRef.current;
        if (
          !active.collaborationId ||
          streamed.collaborationId !== active.collaborationId ||
          streamed.runId === active.runId
        ) {
          return;
        }
        const candidateCreatedAt = Date.parse(streamed.createdAt);
        const activeBoundaryAt = Date.parse(active.boundaryAt ?? '');
        if (
          Number.isFinite(candidateCreatedAt) &&
          Number.isFinite(activeBoundaryAt) &&
          candidateCreatedAt < activeBoundaryAt
        ) {
          return;
        }
        activeRunIdentityRef.current = {
          collaborationId: streamed.collaborationId,
          runId: streamed.runId,
          boundaryAt: streamed.createdAt
        };
        setLifecycleEvents([]);
        setCollaborations((current) =>
          current.map((item) =>
            item.collaborationId === streamed.collaborationId
              ? {
                  ...item,
                  activeRunId: streamed.runId,
                  prompt: visibleOfficeAgentMessage(
                    streamed.message?.trim() || streamed.goal.title
                  ),
                  status: streamed.status,
                  waitingForEvent: collaborationRunIsWaitingForEvent(streamed),
                  createStreaming: false,
                  streamedSnapshot: streamed,
                  updatedAt: streamed.updatedAt
                }
              : item
          )
        );
      },
      onLifecycle: (event) => {
        if (event.runId && event.runId !== activeCollaboration?.activeRunId) return;
        setLifecycleEvents((current) => mergeLifecycleEvents(current, event));
      }
    }
  );
  const authoritativeCurrentRun = activeCollaboration?.activeRunId
    ? (runQuery.data ?? activeCollaboration.streamedSnapshot)
    : undefined;
  useEffect(() => {
    const runId = authoritativeCurrentRun?.runId;
    const durable = authoritativeCurrentRun?.userInputs;
    if (!runId || !durable?.length) return;
    const durableIDs = new Set(durable.map((input) => input.id));
    setOptimisticRunUserInputs((current) => {
      const optimistic = current[runId];
      if (!optimistic?.some((input) => durableIDs.has(input.id))) return current;
      const remaining = optimistic.filter((input) => !durableIDs.has(input.id));
      if (remaining.length) return { ...current, [runId]: remaining };
      const next = { ...current };
      delete next[runId];
      return next;
    });
  }, [authoritativeCurrentRun?.runId, authoritativeCurrentRun?.userInputs]);
  const currentRun = authoritativeCurrentRun
    ? {
        ...authoritativeCurrentRun,
        userInputs: mergeCollaborationRunUserInputs(
          authoritativeCurrentRun.userInputs,
          optimisticRunUserInputs[authoritativeCurrentRun.runId]
        )
      }
    : undefined;
  const automationCollaborationId = activeCollaborationId || currentRun?.collaborationId;
  function composerPreferenceRestoreState() {
    const scope = activeCollaborationId || routeCid;
    if (composerPreferenceRestoreRef.current.scope !== scope) {
      composerPreferenceRestoreRef.current = { scope, restored: false, edited: new Set() };
    }
    return composerPreferenceRestoreRef.current;
  }
  useEffect(() => {
    if (
      !activeCollaborationId ||
      currentRun?.collaborationId !== activeCollaborationId ||
      currentRun.modelPreference === undefined
    )
      return;
    const restore = composerPreferenceRestoreState();
    if (restore.restored) return;
    restore.restored = true;
    // Restore once on entering the collaboration. Streaming snapshots and a
    // late initial read must not overwrite choices made for the next message.
    if (!restore.edited.has('model')) setModelId(currentRun.modelPreference);
    if (!restore.edited.has('thinking') && currentRun.thinkingEffort) {
      setThinking(currentRun.thinkingEffort);
    }
    if (!restore.edited.has('speed') && currentRun.speedPreference) {
      setSpeed(currentRun.speedPreference);
    }
    if (!restore.edited.has('parameters') && currentRun.modelParameters) {
      setModelParameters(currentRun.modelParameters);
    }
  }, [
    activeCollaborationId,
    currentRun?.collaborationId,
    currentRun?.modelPreference,
    currentRun?.thinkingEffort,
    currentRun?.speedPreference,
    currentRun?.modelParameters
  ]);
  useEffect(() => {
    if (
      !activeCollaborationId ||
      currentRun?.collaborationId !== activeCollaborationId ||
      !currentRun.matterSelection
    )
      return;
    setMatterRunSelection((current) =>
      current?.collaborationId === activeCollaborationId
        ? current
        : { collaborationId: activeCollaborationId, context: currentRun.matterSelection! }
    );
  }, [activeCollaborationId, currentRun?.collaborationId, currentRun?.matterSelection]);
  useEffect(() => {
    if (!authUser?.tenantId || !authUser.id || !automationCollaborationId) return;
    try {
      const recovered = pendingAutomationReview(
        authUser.tenantId,
        authUser.id,
        automationCollaborationId
      );
      setAutomationDraft((current) =>
        current &&
        current.tenantId === authUser.tenantId &&
        current.userId === authUser.id &&
        current.collaborationId === automationCollaborationId
          ? current
          : recovered
      );
    } catch {
      /* The form reports unavailable storage before any write. */
    }
  }, [authUser?.tenantId, authUser?.id, automationCollaborationId]);
  activeRunIdentityRef.current = {
    collaborationId: activeRunCollaborationId,
    runId: activeCollaboration?.activeRunId,
    boundaryAt:
      currentRun?.createdAt ??
      activeCollaboration?.streamedSnapshot?.createdAt ??
      activeCollaboration?.updatedAt
  };
  const hydratedPluginRunRef = useRef('');
  useEffect(() => {
    if (!currentRun?.plugins || hydratedPluginRunRef.current === currentRun.runId) {
      return;
    }
    hydratedPluginRunRef.current = currentRun.runId;
    setPluginCombination(normalizeCombination(currentRun.requestedPlugins ?? currentRun.plugins));
    setCapabilityMode(currentRun.capabilityMode || 'auto');
  }, [
    currentRun?.plugins,
    currentRun?.requestedPlugins,
    currentRun?.capabilityMode,
    currentRun?.runId
  ]);
  const restoringRunPlugins = Boolean(
    (routeCid && !activeCollaboration && collaborationHistory.isLoading) ||
    (activeCollaboration?.activeRunId &&
      (runQuery.isLoading || (runQuery.isFetching && !currentRun?.plugins)))
  );
  useEffect(() => {
    setRuntimePluginCount(undefined);
  }, [currentRun?.runId]);
  const approvalRequest = useMemo(() => extractApprovalRequest(currentRun), [currentRun]);
  const inputRequests = useMemo(() => extractInputRequests(currentRun), [currentRun]);
  const visibleInputRequest = inputRequests[0];
  const composerInputRequest = approvalRequest ? undefined : visibleInputRequest;
  const automationCandidateSource = useMemo(
    () => (currentRun ? runReplyText(currentRun) : ''),
    [currentRun]
  );
  const automationCandidates = useMemo(
    () => collaborationAutomationCandidates(automationCandidateSource),
    [automationCandidateSource]
  );
  useEffect(() => {
    if (!currentRun || !['general', 'automation'].includes(currentPurpose)) return;
    const runId = currentRun.runId;
    if (currentRun.presentation.lifecycle !== 'terminal') {
      automationRunsObservedActiveRef.current.clear();
      automationRunsObservedActiveRef.current.add(runId);
      return;
    }
    const observedActive = automationRunsObservedActiveRef.current.delete(runId);
    if (
      currentRun.status !== 'succeeded' ||
      !observedActive ||
      automationRunsPromptedRef.current.has(runId)
    ) {
      return;
    }
    automationRunsPromptedRef.current.add(runId);
    if (!automationCandidates.length) return;
    setAutomationSuggestionIndex(0);
    setAutomationSuggestion({
      runId,
      collaborationTitle: activeCollaboration?.title || currentRun.goal.title,
      candidates: automationCandidates
    });
  }, [activeCollaboration?.title, automationCandidates, currentPurpose, currentRun]);
  useEffect(() => {
    if (automationSuggestion && currentRun?.runId !== automationSuggestion.runId) {
      setAutomationSuggestion(undefined);
    }
  }, [automationSuggestion, currentRun?.runId]);
  const [inputRequestSequence, setInputRequestSequence] = useState<{
    runId?: string;
    ids: string[];
  }>({ ids: [] });

  const routePromptSeedRef = useRef(routePrompt);
  useEffect(() => {
    if (
      (location.state as { focusCollaborationComposer?: string } | null)
        ?.focusCollaborationComposer !== activeCollaborationId ||
      !activeCollaborationId
    )
      return;
    const frame = requestAnimationFrame(() => composerInputRef.current?.focus());
    return () => cancelAnimationFrame(frame);
  }, [location.key, location.state, activeCollaborationId]);
  useEffect(() => {
    // Hand-off prompts (for example, from an automation template) only seed the
    // composer once on mount; later route changes must not clobber typing.
    if (routePromptSeedRef.current || initialMentionAgentRef.current) {
      composerInputRef.current?.focus();
    }
  }, []);
  useEffect(() => {
    const pending = new Set(inputRequests.map((request) => request.interactionId));
    setInputDrafts((current) => {
      const retained = Object.fromEntries(
        Object.entries(current).filter(([interactionId]) => pending.has(interactionId))
      );
      return Object.keys(retained).length === Object.keys(current).length ? current : retained;
    });
  }, [inputRequests]);
  useEffect(() => {
    const runId = currentRun?.runId;
    const pendingIds = inputRequests.map((request) => request.interactionId);
    setInputRequestSequence((current) => {
      if (current.runId !== runId) return { runId, ids: pendingIds };
      const ids = [...current.ids];
      for (const id of pendingIds) if (!ids.includes(id)) ids.push(id);
      return ids.length === current.ids.length ? current : { runId, ids };
    });
  }, [currentRun?.runId, inputRequests]);
  const agentCollaborationQuery = useCollaborationState(activeCollaborationId, {
    enabled: signedIn && Boolean(activeCollaborationId && (activeCollaboration || routeCid))
  });
  const collaborationState =
    agentCollaborationQuery.data?.collaborationId === activeCollaborationId
      ? agentCollaborationQuery.data
      : undefined;
  const generatedTitle = collaborationState?.title;
  useEffect(() => {
    if (!activeCollaborationId || !generatedTitle || generatedTitle === '新的协作') return;
    const title = collaborationTitle(generatedTitle);
    setCollaborations((current) =>
      current.map((item) =>
        item.collaborationId === activeCollaborationId &&
        (item.title !== title || item.generatedTitle !== generatedTitle)
          ? { ...item, title, generatedTitle }
          : item
      )
    );
  }, [activeCollaborationId, generatedTitle]);
  const collaborationUsage = useCollaborationUsage(activeCollaborationId, {
    enabled:
      signedIn && Boolean(activeCollaborationId && (activeCollaboration?.activeRunId || routeCid))
  });
  const lifecycle = currentRun?.presentation.lifecycle;
  const busy = Boolean(
    entryResolving ||
    entryAdmission ||
    (activeCollaboration &&
      (activeCollaboration.status === 'launching' ||
        (activeCollaboration.activeRunId && lifecycle !== 'terminal')))
  );
  const running = Boolean(
    activeCollaboration && (activeCollaboration.status === 'launching' || lifecycle === 'active')
  );

  // —— 会议模式：共享流式 ASR，每段稳定转写形成独立持久轮次 ——

  const [meetingSnapshot, setMeetingSnapshot] = useState<MeetingTranscriptionSnapshot>({
    phase: 'idle',
    startedAt: null,
    charCount: 0,
    bufferedChars: 0,
    interimText: ''
  });
  const [meetingNow, setMeetingNow] = useState(Date.now());
  const [meetingPendingDeliveries, setMeetingPendingDeliveries] = useState(0);
  const [meetingDeliveryBlocked, setMeetingDeliveryBlocked] = useState(false);
  const meetingControllerRef = useRef<MeetingTranscriptionController | null>(null);
  const meetingInstructionsRef = useRef('');
  const meetingMaterialsRef = useRef<AgentAttachmentView[]>([]);
  const meetingQueueRef = useRef<
    Array<{
      messages: MeetingRunMessages;
      attachments: AgentAttachmentView[];
      acknowledge?: () => void;
      attempts: number;
    }>
  >([]);
  const meetingPumpRunningRef = useRef(false);
  const meetingFinalizingRef = useRef(false);
  const meetingTranscriptRef = useRef<MeetingTranscriptSegment[]>([]);
  const meetingStartedAtRef = useRef<number | null>(null);
  const meetingRetryTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const submitRunRef = useRef(submitRun);
  submitRunRef.current = submitRun;

  useEffect(() => {
    if (meetingSnapshot.phase === 'idle') return undefined;
    const timer = setInterval(() => setMeetingNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [meetingSnapshot.phase]);

  useEffect(
    () => () => {
      if (meetingRetryTimerRef.current) clearTimeout(meetingRetryTimerRef.current);
      meetingRetryTimerRef.current = null;
      meetingControllerRef.current?.dispose();
      meetingControllerRef.current = null;
    },
    []
  );

  const pumpMeetingQueue = useCallback(async () => {
    if (meetingRetryTimerRef.current) clearTimeout(meetingRetryTimerRef.current);
    meetingRetryTimerRef.current = null;
    if (meetingPumpRunningRef.current || busy || startRun.isPending || compactContext.isPending) {
      return;
    }
    meetingPumpRunningRef.current = true;
    try {
      const item = meetingQueueRef.current[0];
      if (!item) return;
      if (item.attempts >= meetingDeliveryMaxAttempts) {
        setMeetingDeliveryBlocked(true);
        return;
      }
      try {
        const admitted = await submitRunRef.current?.(item.messages.modelMessage, {
          userMessage: item.messages.userMessage,
          attachments: item.attachments,
          preserveComposer: true
        });
        if (admitted) {
          meetingQueueRef.current.shift();
          setMeetingPendingDeliveries(meetingQueueRef.current.length);
          setMeetingDeliveryBlocked(false);
          item.acknowledge?.();
          return;
        }
      } catch {
        // The same queued item remains authoritative and is retried below.
      }
      item.attempts += 1;
      if (item.attempts === 1) {
        void message.warning('会议转写已在本地排队，正在重新送达协作');
      }
      const retryDelay = meetingDeliveryRetryDelay(item.attempts);
      if (retryDelay === null) {
        setMeetingDeliveryBlocked(true);
        void message.warning('会议转写自动送达已重试 5 次，请手动重新送达');
        return;
      }
      meetingRetryTimerRef.current = globalThis.setTimeout(() => {
        meetingRetryTimerRef.current = null;
        void pumpMeetingQueue();
      }, retryDelay);
    } finally {
      meetingPumpRunningRef.current = false;
    }
  }, [busy, compactContext.isPending, message, startRun.isPending]);

  useEffect(() => {
    if (
      meetingQueueRef.current.length === 0 ||
      busy ||
      startRun.isPending ||
      compactContext.isPending
    ) {
      return;
    }
    void pumpMeetingQueue();
  }, [busy, compactContext.isPending, pumpMeetingQueue, startRun.isPending]);

  const enqueueMeetingRun = useCallback(
    (
      messages: MeetingRunMessages,
      attachments: AgentAttachmentView[] = [],
      acknowledge?: () => void
    ) => {
      meetingQueueRef.current.push({
        messages: withMeetingInstructions(messages, meetingInstructionsRef.current),
        attachments: [...meetingMaterialsRef.current, ...attachments],
        acknowledge,
        attempts: 0
      });
      setMeetingPendingDeliveries(meetingQueueRef.current.length);
      void pumpMeetingQueue();
    },
    [pumpMeetingQueue]
  );

  const retryMeetingDelivery = useCallback(() => {
    const item = meetingQueueRef.current[0];
    if (!item) return;
    item.attempts = 0;
    setMeetingDeliveryBlocked(false);
    void pumpMeetingQueue();
  }, [pumpMeetingQueue]);

  const handleMeetingFlush = useCallback(
    (text: string, elapsedMs: number) => {
      const segment = { stamp: formatMeetingClock(elapsedMs), text: text.trim() };
      if (!segment.text) return;
      meetingTranscriptRef.current.push(segment);
      const messages = meetingBatchRunMessages(meetingTranscriptRef.current);
      if (!messages) return;
      const controller = meetingControllerRef.current;
      enqueueMeetingRun(messages, [], () => controller?.acknowledge(segment.text.length));
    },
    [enqueueMeetingRun]
  );

  const openMeetingMode = useCallback(() => {
    if (meetingControllerRef.current) return;
    if (meetingFinalizingRef.current) {
      void message.info('上一场会议正在结束并整理纪要，请稍候');
      return;
    }
    if (meetingQueueRef.current.length > 0 || meetingPumpRunningRef.current) {
      void message.info('上一场会议仍有转写在送达，请稍候再开始');
      return;
    }
    if (!signedIn) {
      requestLogin('missing');
      return;
    }
    if (attachments.some((item) => item.state !== 'ready' || !item.attachment)) {
      void message.warning('请等待附件上传完成，或移除上传失败的附件');
      return;
    }
    meetingInstructionsRef.current = expandComposerTaggedPrompt(inputValue).modelMessage;
    meetingMaterialsRef.current = attachments.flatMap((item) =>
      item.attachment ? [item.attachment] : []
    );
    meetingQueueRef.current = [];
    meetingTranscriptRef.current = [];
    meetingStartedAtRef.current = Date.now();
    setMeetingPendingDeliveries(0);
    const controller = new MeetingTranscriptionController({
      onSnapshot: setMeetingSnapshot,
      onFlush: handleMeetingFlush,
      onError: (errorMessage) => {
        void message.error(errorMessage);
        if (!meetingFinalizingRef.current && meetingTranscriptRef.current.length > 0) {
          const elapsedMs = Math.max(0, Date.now() - (meetingStartedAtRef.current ?? Date.now()));
          const finalMessages = meetingFinalRunMessages(
            meetingTranscriptRef.current,
            formatMeetingClock(elapsedMs)
          );
          if (finalMessages) {
            enqueueMeetingRun({
              ...finalMessages,
              userMessage: '语音连接中断，生成纪要'
            });
          }
        }
      },
      onClosed: () => {
        if (meetingControllerRef.current === controller) {
          meetingControllerRef.current = null;
        }
      }
    });
    meetingControllerRef.current = controller;
    void controller
      .start()
      .then(() => {
        setMeetingReady(false);
        void message.success('会议转写已开始，稳定文本将实时进入当前协作');
      })
      .catch((cause: unknown) => {
        meetingControllerRef.current = null;
        setMeetingSnapshot(controller.snapshot);
        void message.error(cause instanceof Error ? cause.message : '无法开始会议转写');
      });
  }, [
    attachments,
    enqueueMeetingRun,
    handleMeetingFlush,
    inputValue,
    message,
    requestLogin,
    signedIn
  ]);

  const finishMeetingMode = useCallback(async () => {
    const controller = meetingControllerRef.current;
    if (!controller || meetingFinalizingRef.current) return;
    meetingFinalizingRef.current = true;
    try {
      const result = await controller.stop();
      meetingControllerRef.current = null;
      const elapsed = formatMeetingClock(result.elapsedMs);
      const tail = result.remainingText.trim()
        ? { stamp: elapsed, text: result.remainingText.trim() }
        : undefined;
      if (tail) meetingTranscriptRef.current.push(tail);
      const finalAttachments: AgentAttachmentView[] = [];
      if (result.audioLimitExceeded) {
        void message.warning('会议录音超过附件大小上限，未保留录音文件；实时转写不受影响');
      } else if (result.audioBlob && result.audioBlob.size > 0) {
        try {
          const file = new File(
            [result.audioBlob],
            `会议录音-${formatMeetingClock(result.elapsedMs).replace(/:/gu, '')}.webm`,
            { type: result.audioBlob.type || 'audio/webm' }
          );
          if (file.size <= AGENT_COMPOSER_MAX_ATTACHMENT_BYTES) {
            const uploaded = await uploadAttachment.mutateAsync(file);
            finalAttachments.push(uploaded);
            void message.success('会议录音已作为本轮附件保留');
          } else {
            void message.warning('会议录音超过附件大小上限，未上传录音文件');
          }
        } catch {
          void message.warning('会议录音上传失败；实时转写和纪要生成不受影响');
        }
      }
      const finalMessages = meetingFinalRunMessages(meetingTranscriptRef.current, elapsed, tail);
      enqueueMeetingRun(
        finalMessages,
        finalAttachments,
        tail ? () => controller.acknowledge(tail.text.length) : undefined
      );
      meetingStartedAtRef.current = null;
    } catch (cause) {
      void message.error(cause instanceof Error ? cause.message : '结束会议转写失败');
      const elapsedMs = Math.max(0, Date.now() - (meetingStartedAtRef.current ?? Date.now()));
      const finalMessages = meetingFinalRunMessages(
        meetingTranscriptRef.current,
        formatMeetingClock(elapsedMs)
      );
      if (finalMessages) {
        enqueueMeetingRun({
          ...finalMessages,
          userMessage: '会议录音已停止，生成纪要'
        });
      }
    } finally {
      meetingFinalizingRef.current = false;
    }
  }, [enqueueMeetingRun, message, uploadAttachment]);

  const configuredPluginCount = new Set([
    ...pluginCombination.collaborationPluginIds,
    ...pluginCombination.agentOverrides.flatMap((item) => item.addPluginIds)
  ]).size;
  const pluginControlCount =
    currentRun && lifecycle !== 'terminal' && runtimePluginCount !== undefined
      ? runtimePluginCount
      : configuredPluginCount;
  const runningCollaborationIds = useMemo(() => {
    const ids = new Set<string>();
    for (const collaboration of collaborations) {
      if (collaborationIsRunning(collaboration)) ids.add(collaboration.id);
    }
    if (running && activeCollaboration) ids.add(activeCollaboration.id);
    return ids;
  }, [activeCollaboration, running, collaborations]);
  const realtimeStreaming =
    running && collaborationChannelStatus === 'connected' && !runQuery.error;
  const cancelRequested = Boolean(currentRun?.cancelRequestedAt);
  const canCancel =
    (activeCollaboration?.status === 'launching' || runAllowsAction(currentRun, 'cancel')) &&
    !cancelRequested &&
    !cancelRun.isPending &&
    Boolean(activeCollaboration?.activeRunId || startRun.isPending);
  const pauseControlPending = pauseRun.isPending || continueRun.isPending;
  const recoveryControlPending = resumeRun.isPending || retryRun.isPending;
  const composerCommands = useMemo<AgentInputComposerCommand[]>(
    () => [
      {
        id: 'compact-context',
        name: '压缩/compact',
        pendingName: '正在压缩…',
        description: activeCollaborationId
          ? '整理当前协作历史，并归并到协作记忆'
          : '开始协作后可压缩历史上下文',
        disabled: !activeCollaborationId || busy,
        pending: compactContext.isPending
      }
    ],
    [activeCollaborationId, busy, compactContext.isPending]
  );
  const canPause =
    runAllowsAction(currentRun, 'pause') &&
    !pauseControlPending &&
    !cancelRun.isPending &&
    Boolean(activeCollaboration?.activeRunId);
  const canContinue =
    runAllowsAction(currentRun, 'continue') &&
    !pauseControlPending &&
    !cancelRun.isPending &&
    Boolean(activeCollaboration?.activeRunId);
  const canResume = runAllowsAction(currentRun, 'resume') && !recoveryControlPending;
  const canRetry = runAllowsAction(currentRun, 'retry') && !recoveryControlPending;
  const runUsage = currentRun?.usage;
  const participantNames = [
    ...new Set((currentRun?.steps ?? []).map((step) => step.agentName).filter(Boolean))
  ];
  const requestedParticipantNames = selectedParticipants
    .filter((item) => item.kind === 'agent')
    .map((item) => item.name);
  const displayedParticipantNames = participantNames.length
    ? participantNames
    : requestedParticipantNames;
  const visibleCollaborators = useMemo(
    () =>
      listVisibleCollaborators({
        collaborators: collaborationCollaborators.data?.data,
        participantNames: displayedParticipantNames,
        agentNamesById,
        humanCollaboratorName: authUser?.name ?? '我',
        currentUserId: authUser?.id
      }),
    [
      agentNamesById,
      authUser?.id,
      authUser?.name,
      collaborationCollaborators.data?.data,
      displayedParticipantNames
    ]
  );
  function removeCollaborator(member: CollaborationMemberDisplay) {
    const principal = member.member.principal;
    if (
      !activeCollaborationId ||
      !member.removable ||
      (principal.type !== 'human' && principal.type !== 'agent') ||
      removingCollaboratorId
    )
      return;
    const input = {
      collaborationId: activeCollaborationId,
      principalType: principal.type,
      principalId: principal.id
    };
    modal.confirm({
      title: `移除协作者「${member.name}」？`,
      content: '移除后将不再是本次协作成员，历史消息和已有执行记录会保留。',
      okText: '移除',
      okButtonProps: { danger: true },
      cancelText: '取消',
      onOk: async () => {
        setRemovingCollaboratorId(member.key);
        try {
          await collaborationsApi.removeCollaborator(input);
          await collaborationCollaborators.refetch();
          message.success(`已移除 ${member.name}`);
        } catch (error) {
          message.warning(
            collaborationRequestFeedback(error, '移除协作者结果尚未确认，请刷新成员列表核对')
          );
        } finally {
          setRemovingCollaboratorId(undefined);
        }
      }
    });
  }

  const mattersMainView = Boolean(activeCollaboration) && workspaceView === 'matters';
  const artifactsMainView = Boolean(activeCollaboration) && workspaceView === 'artifacts';
  const membersMainView = Boolean(activeCollaboration) && workspaceView === 'members';
  const materialsMainView = Boolean(activeCollaboration) && workspaceView === 'materials';
  const pluginsMainView = Boolean(activeCollaboration) && workspaceView === 'plugins';
  const memoryMainView = Boolean(activeCollaboration) && workspaceView === 'memory';
  const knowledgeMainView = materialsMainView || pluginsMainView || memoryMainView;
  const headerRailOpen =
    Boolean(activeCollaboration) &&
    !mattersMainView &&
    !artifactsMainView &&
    !membersMainView &&
    !knowledgeMainView &&
    (workspaceView !== 'messages' || headerOverlay !== null);
  const workspaceViewport = useCollaborationWorkspaceViewport(Boolean(activeCollaboration));
  const {
    openOfficePreview,
    closeOfficePreview,
    officePreviewOpen,
    officeAgentRequest,
    clearOfficeAgentRequest,
    setOfficeCollaborationId,
    officeModificationAnnotations,
    snapshotOfficeReviewAnnotations,
    rollbackOfficeReviewAnnotations,
    updateOfficeModificationAnnotation,
    focusOfficeSelection
  } = useOfficePreview();
  const contextRailVisible = !officePreviewOpen && headerRailOpen;
  const overviewVisible =
    !officePreviewOpen &&
    headerOverlay === 'overview' &&
    (!workspaceViewport.compact || workspaceExplicitOpen);
  const [officeEditReferences, setOfficeEditReferences] = useState<OfficeEditReferenceDraft[]>([]);
  const consumedOfficeRequest = useRef('');
  const officeContentReferences = useMemo<AgentInputComposerContentReference[]>(
    () =>
      officeEditReferences.map((reference) => ({
        id: reference.id,
        title: reference.selection.name,
        location: reference.selection.label,
        detail: `${reference.selection.format.toUpperCase()} · 版本 ${reference.selection.version}`,
        items: reference.annotations.map((item) => ({ id: item.id, text: item.text }))
      })),
    [officeEditReferences]
  );
  const officeEditAnnotationCount = useMemo(
    () =>
      officeEditReferences.reduce((count, reference) => count + reference.annotations.length, 0),
    [officeEditReferences]
  );
  useEffect(() => {
    setOfficeEditReferences([]);
    consumedOfficeRequest.current = '';
    setOfficeCollaborationId?.(activeCollaborationId);
  }, [activeCollaborationId, setOfficeCollaborationId]);
  useEffect(() => {
    if (!officeAgentRequest || consumedOfficeRequest.current === officeAgentRequest.id) return;
    consumedOfficeRequest.current = officeAgentRequest.id;
    const references: OfficeEditReferenceDraft[] = (
      officeAgentRequest.references ?? [
        {
          selection: officeAgentRequest.selection,
          annotations: officeAgentRequest.annotations ?? []
        }
      ]
    ).map((request) => ({
      id: officeEditReferenceId(request.selection),
      selection: request.selection,
      annotations: request.annotations
    }));
    const existing = new Set(officeEditReferences.map((reference) => reference.id));
    const additions = new Set(references.map((reference) => reference.id));
    for (const id of existing) additions.delete(id);
    if (existing.size + additions.size > 16) {
      void message.warning('对话最多保留 16 个文档引用，请先移除部分引用');
      clearOfficeAgentRequest?.();
      return;
    }
    setOfficeEditReferences((current) => {
      const next = [...current];
      for (const reference of references) {
        const existingIndex = next.findIndex((item) => item.id === reference.id);
        if (existingIndex >= 0) next[existingIndex] = reference;
        else next.push(reference);
      }
      return next;
    });
    setPluginCombination((value) => ({
      ...value,
      collaborationPluginIds: [...new Set([...value.collaborationPluginIds, 'keeco.office.office'])]
    }));
    clearOfficeAgentRequest?.();
    composerInputRef.current?.focus();
  }, [officeAgentRequest, clearOfficeAgentRequest]);
  useEffect(() => {
    setOfficeEditReferences((current) => {
      if (!current.length) return current;
      let changed = false;
      const next = current.map((reference) => {
        const annotations = reference.annotations.flatMap((draft) => {
          const persisted = officeModificationAnnotations.find((item) => item.id === draft.id);
          return persisted?.status === 'open' &&
            officeEditReferenceId(persisted.selection) === reference.id
            ? [persisted]
            : [];
        });
        if (
          annotations.length === reference.annotations.length &&
          annotations.every((item, index) => item === reference.annotations[index])
        ) {
          return reference;
        }
        changed = true;
        return { ...reference, annotations };
      });
      return changed ? next : current;
    });
  }, [officeModificationAnnotations]);
  const documentSplit = useDocumentSplit(officePreviewOpen);
  useEffect(() => {
    if (!officePreviewOpen) return;
    // Document links can also open from message cards or an existing proposal.
    // They replace the detail rail; closing the document returns to the chat.
    setPreviewTarget(undefined);
    setWorkspaceView('messages');
    setHeaderOverlay(null);
    setWorkspaceWide(false);
    setWorkspaceExplicitOpen(false);
  }, [officePreviewOpen]);

  function backToOverview() {
    closeOfficePreview?.();
    setPreviewTarget(undefined);
    setWorkspaceView('messages');
    setHeaderOverlay('overview');
    setWorkspaceWide(false);
    setWorkspaceExplicitOpen(true);
  }

  function closeWorkspace() {
    setPreviewTarget(undefined);
    setWorkspaceView('messages');
    setHeaderOverlay(null);
    setWorkspaceWide(false);
    setWorkspaceExplicitOpen(false);
  }

  function toggleHeaderOverlay(next: CollaborationHeaderOverlay) {
    closeOfficePreview?.();
    setWorkspaceExplicitOpen(true);
    setPreviewTarget(undefined);
    setWorkspaceWide(false);
    setWorkspaceView('messages');
    setHeaderOverlay((current) => (current === next ? null : next));
  }

  function changeWorkspace(view: CollaborationWorkspaceView) {
    closeOfficePreview?.();
    if (view === 'matters') setMatterDetailSelection(undefined);
    setWorkspaceExplicitOpen(view !== 'messages');
    setPreviewTarget(undefined);
    setWorkspaceWide(false);
    setHeaderOverlay(null);
    setWorkspaceView(view);
  }

  function openMatter(matterId: string) {
    if (!activeCollaborationId) return;
    changeWorkspace('matters');
    setMatterDetailSelection({ collaborationId: activeCollaborationId, matterId });
  }

  const visibleCollaborationTurns = useMemo(() => {
    return mergeRunHistory(
      activeCollaborationId ? (localRunHistory[activeCollaborationId] ?? []) : [],
      collaborationState?.runs ?? []
    ).map((turn) => ({ ...turn, message: visibleOfficeAgentMessage(turn.message) }));
  }, [activeCollaborationId, localRunHistory, collaborationState?.runs]);
  const priorRuns = useMemo(
    () =>
      visibleCollaborationTurns.filter((turn) => turn.runId !== activeCollaboration?.activeRunId),
    [activeCollaboration?.activeRunId, visibleCollaborationTurns]
  );
  const humanHelpTurnGroups = useMemo(() => {
    const liveTurn =
      currentRun && activeCollaboration
        ? { ...currentRun, message: activeCollaboration.prompt }
        : undefined;
    return groupCollaborationHumanHelpTurns(liveTurn ? [...priorRuns, liveTurn] : priorRuns);
  }, [activeCollaboration, currentRun, priorRuns]);
  const absorbPendingHumanHelp =
    Boolean(activeCollaboration) &&
    !currentRun &&
    shouldAbsorbHumanHelpPrompt(activeCollaboration?.prompt ?? '', priorRuns[priorRuns.length - 1]);
  const liveHumanHelpGroupIndex = currentRun
    ? humanHelpTurnGroups.findIndex((group) =>
        group.some((turn) => turn.runId === currentRun.runId)
      )
    : absorbPendingHumanHelp
      ? humanHelpTurnGroups.length - 1
      : -1;
  const priorHumanHelpGroups = humanHelpTurnGroups.filter(
    (_, index) => index !== liveHumanHelpGroupIndex
  );
  const liveHumanHelpGroup =
    liveHumanHelpGroupIndex >= 0 ? humanHelpTurnGroups[liveHumanHelpGroupIndex] : undefined;
  const userMessageLocatorItems = useMemo<CollaborationUserMessageLocatorItem[]>(() => {
    if (!activeCollaboration) return [];
    return [
      ...priorRuns.flatMap((turn) => [
        { id: turn.runId, content: turn.message },
        ...collaborationRunUserInputSearchItems(turn)
      ]),
      {
        id: activeCollaboration.activeRunId ?? activeCollaboration.id,
        content: activeCollaboration.prompt
      },
      ...(currentRun ? collaborationRunUserInputSearchItems(currentRun) : []),
      ...composerCommandTurns
        .filter((turn) => turn.collaborationId === activeCollaboration.collaborationId)
        .map((turn) => ({ id: turn.id, content: turn.content }))
    ].filter((item) => !isAskHumanHelpReply(item.content));
  }, [activeCollaboration, composerCommandTurns, currentRun, priorRuns]);
  const resourceCounts = useCollaborationResourceCounts(
    activeCollaborationId,
    !getDesignSuiteState()
  );
  const sideItems = useMemo(
    () =>
      collectCollaborationSideItems({
        runs: [
          ...priorRuns,
          ...(currentRun ? [{ ...currentRun, message: activeCollaboration?.prompt }] : [])
        ],
        composerAttachments: attachments,
        messageReferences
      }),
    [activeCollaboration?.prompt, attachments, currentRun, messageReferences, priorRuns]
  );
  // Overview describes the latest work. Scrolling or locating an older message
  // must not replace its current result with a stale run's failure or artifacts.
  const overviewRun = currentRun ?? priorRuns.at(-1);
  const overviewReferences = useMemo(
    () => (overviewRun ? collectCollaborationSideItems({ runs: [overviewRun] }).references : []),
    [overviewRun]
  );
  const collaborationSearchItems = useMemo(() => {
    const memoryDocument = collaborationMemory.data?.documents.find(
      (item) => item.entityType === 'collaboration'
    );
    return collectCollaborationWorkspaceSearchItems({
      userMessages: userMessageLocatorItems,
      agentMessages: [
        ...priorRuns.flatMap(collaborationAssistantSearchItems),
        ...(currentRun ? collaborationAssistantSearchItems(currentRun) : [])
      ],
      collaborators: visibleCollaborators,
      artifacts: sideItems.references.filter((item) => item.kind !== 'citation'),
      memories: [
        ...sideItems.memories,
        ...(memoryDocument?.text
          ? [{ id: 'collaboration-memory', summary: memoryDocument.text }]
          : [])
      ]
    });
  }, [
    collaborationMemory.data?.documents,
    currentRun,
    priorRuns,
    sideItems.memories,
    sideItems.references,
    userMessageLocatorItems,
    visibleCollaborators
  ]);
  const transcriptRevision = useMemo(
    () => collaborationTranscriptRevision(currentRun),
    [currentRun]
  );
  const transcriptScroll = useCollaborationTranscriptScroll({
    collaborationId: activeCollaboration?.id,
    historyKey: visibleCollaborationTurns[0]?.runId,
    revision: `${activeCollaboration?.prompt ?? ''}\n${transcriptRevision}`,
    hidden:
      (workspaceViewport.compact && workspaceExplicitOpen && contextRailVisible) ||
      artifactsMainView ||
      membersMainView ||
      knowledgeMainView
  });
  const taskContentRef = transcriptScroll.viewportRef;
  useEffect(() => {
    setWorkspaceView('messages');
    setHeaderOverlay(null);
    setWorkspaceWide(false);
    setWorkspaceExplicitOpen(false);
    setPreviewTarget(undefined);
    setCollaborationSettingsOpen(false);
    lastScenarioPromptRef.current = undefined;
    setMeetingReady(false);
  }, [activeCollaborationKey]);
  const hasTodayCollaboration = collaborations.length > 0;
  const greeting = experience?.greeting ?? emptyGreeting(hasTodayCollaboration);
  const displayedQuickActions: Array<AgentPageQuickAction | CollaborationScenario> =
    experience?.quickActions ?? collaborationScenarios;
  useEffect(() => {
    if (!activeCollaboration?.activeRunId || !currentRun) return;
    const waitingForEvent = collaborationRunIsWaitingForEvent(currentRun);
    setCollaborations((current) => {
      let changed = false;
      const next = current.map((collaboration) => {
        if (
          collaboration.activeRunId !== currentRun.runId ||
          (collaboration.status === currentRun.status &&
            Boolean(collaboration.waitingForEvent) === waitingForEvent)
        ) {
          return collaboration;
        }
        changed = true;
        return { ...collaboration, status: currentRun.status, waitingForEvent };
      });
      return changed ? next : current;
    });
  }, [activeCollaboration?.activeRunId, currentRun]);

  const historyFirstPageKey = (collaborationHistory.data?.data ?? [])
    .map((item) => item.collaborationId)
    .join(',');
  useEffect(() => {
    setHistoryExtraPages((current) => (current.length ? [] : current));
    setHistoryHasMore(Boolean(collaborationHistory.data?.hasMore));
  }, [directAgentId, historyFirstPageKey, collaborationHistory.data?.hasMore]);
  const historySummaries = useMemo(() => {
    const first = collaborationHistory.data?.data ?? [];
    const seen = new Set(first.map((item) => item.collaborationId));
    return [...first, ...historyExtraPages.filter((item) => !seen.has(item.collaborationId))];
  }, [collaborationHistory.data?.data, historyExtraPages]);
  const historySummariesKey = historySummaries
    .map((item) =>
      JSON.stringify([
        item.collaborationId,
        item.updatedAt,
        item.latestRunId,
        item.title,
        item.status,
        item.waitingForEvent,
        parseCollaborationPurpose(item.purpose)
      ])
    )
    .join('|');

  useEffect(() => {
    if (!collaborationHistory.data) {
      if (directAgentId) {
        setCollaborations((current) =>
          current.filter(
            (collaboration) => !collaboration.activeRunId || collaboration.createStreaming
          )
        );
      }
      return;
    }
    const scoped = historySummaries;
    setCollaborations((current) => {
      const meta = readCollaborationRailMeta();
      const byRemoteId = new Map(
        current
          .filter(
            (collaboration): collaboration is WorkspaceCollaboration & { activeRunId: string } =>
              Boolean(collaboration.activeRunId)
          )
          .map((collaboration) => [collaboration.activeRunId, collaboration])
      );
      const byCollaborationId = new Map(
        current.map((collaboration) => [collaboration.collaborationId, collaboration])
      );
      const durableIds = new Set(scoped.map((collaboration) => collaboration.latestRunId));
      const optimistic = current.filter(
        (collaboration) =>
          !collaboration.activeRunId ||
          (!durableIds.has(collaboration.activeRunId) && collaboration.createStreaming)
      );
      const restored = scoped.flatMap((summary) => {
        const collaborationId = summary.collaborationId;
        const prior = byRemoteId.get(summary.latestRunId) ?? byCollaborationId.get(collaborationId);
        const next = overlayWorkspaceCollaboration(
          {
            id: prior?.id ?? summary.collaborationId,
            activeRunId: summary.latestRunId,
            title: collaborationTitle(
              visibleOfficeAgentMessage(
                summary.title && summary.title !== '新的协作'
                  ? summary.title
                  : prior?.generatedTitle || prior?.title || summary.message || summary.goal.title
              )
            ),
            generatedTitle:
              summary.title && summary.title !== '新的协作' ? summary.title : prior?.generatedTitle,
            prompt: visibleOfficeAgentMessage(
              summary.message ?? summary.title ?? summary.goal.title
            ),
            status: summary.status,
            waitingForEvent: Boolean(summary.waitingForEvent),
            collaborationId,
            purpose: parseCollaborationPurpose(summary.purpose),
            createStreaming:
              prior && prior.activeRunId === summary.latestRunId ? prior.createStreaming : false,
            streamedSnapshot:
              prior?.streamedSnapshot?.runId === summary.latestRunId
                ? prior.streamedSnapshot
                : undefined,
            createdAt: summary.createdAt,
            updatedAt: summary.updatedAt,
            createdByUserId: summary.createdByUserId,
            participation: summary.participation
          } satisfies WorkspaceCollaboration,
          meta
        );
        return next ? [next] : [];
      });
      return sameWorkspaceCollaborations(current, [...optimistic, ...restored])
        ? current
        : [...optimistic, ...restored];
    });
  }, [directAgentId, historySummariesKey]);

  const leaveRoutedCollaborationRef = useRef(false);

  useEffect(() => {
    if (!routeCid) {
      leaveRoutedCollaborationRef.current = false;
      return;
    }
    if (leaveRoutedCollaborationRef.current) return;
    const match = collaborations.find(
      (collaboration) => collaboration.collaborationId === routeCid
    );
    if (!match) return;
    setActiveCollaborationKey((current) => (current === match.id ? current : match.id));
  }, [routeCid, collaborations]);

  const joinAttemptedForCid = useRef<string | undefined>(undefined);
  const knowsRoutedCollaboration = Boolean(
    routeCid &&
    (historySummaries.some((item) => item.collaborationId === routeCid) ||
      collaborations.some((item) => item.collaborationId === routeCid))
  );
  useEffect(() => {
    if (!signedIn || !routeCid || collaborationHistory.isLoading || knowsRoutedCollaboration)
      return;
    if (joinAttemptedForCid.current === routeCid) return;
    joinAttemptedForCid.current = routeCid;
    let cancelled = false;
    void collaborationsApi
      .joinCollaborator({ collaborationId: routeCid })
      .then(async () => {
        if (cancelled) return;
        await collaborationHistory.refetch();
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [
    signedIn,
    routeCid,
    collaborationHistory.isLoading,
    collaborationHistory.refetch,
    knowsRoutedCollaboration
  ]);

  useEffect(() => {
    if (!routeCid || leaveRoutedCollaborationRef.current || collaborationHistory.isLoading) return;
    const collaboration = collaborationState;
    if (!collaboration || collaboration.collaborationId !== routeCid) return;
    const historyHasCollaboration = historySummaries.some(
      (summary) => summary.collaborationId === routeCid
    );
    if (historyHasCollaboration) return;
    const latest = collaboration.runs[collaboration.runs.length - 1];
    const hydrated = overlayWorkspaceCollaboration(
      {
        id: collaboration.collaborationId,
        activeRunId: latest?.runId,
        title: collaborationTitle(
          visibleOfficeAgentMessage(
            collaboration.title && collaboration.title !== '新的协作'
              ? collaboration.title
              : latest?.message || latest?.goal.title || '新的协作'
          )
        ),
        generatedTitle: collaboration.title !== '新的协作' ? collaboration.title : undefined,
        prompt: latest ? visibleOfficeAgentMessage(latest.message || latest.goal.title) : '',
        status: latest?.status ?? 'idle',
        waitingForEvent: latest ? collaborationRunIsWaitingForEvent(latest) : false,
        collaborationId: collaboration.collaborationId,
        purpose: parseCollaborationPurpose(collaboration.purpose),
        createdAt: collaboration.createdAt,
        updatedAt: collaboration.updatedAt
      },
      readCollaborationRailMeta()
    );
    if (!hydrated) return;
    setCollaborations((current) =>
      current.some((collaboration) => collaboration.collaborationId === routeCid)
        ? current
        : [hydrated, ...current]
    );
    setActiveCollaborationKey((current) => current ?? hydrated.id);
  }, [
    routeCid,
    collaborationHistory.data,
    collaborationHistory.isLoading,
    collaborationState,
    historySummariesKey
  ]);

  useEffect(() => {
    setActiveUserMessageId((current) =>
      current && userMessageLocatorItems.some((item) => item.id === current)
        ? current
        : userMessageLocatorItems[userMessageLocatorItems.length - 1]?.id
    );
  }, [userMessageLocatorItems]);

  useEffect(() => {
    if (!pendingMessageLocate || workspaceView !== 'messages') return;
    const { kind, id } = pendingMessageLocate;
    setPendingMessageLocate(undefined);
    if (kind === 'userMessage') scrollToUserMessage(id);
    else scrollToAssistantMessage(id);
  }, [pendingMessageLocate, workspaceView]);

  useEffect(() => {
    if (!activeCollaboration || !currentRun) return;
    const latest = new Map(
      collaborationAssistantReferences(currentRun).map((reference) => [reference.id, reference])
    );
    setMessageReferences((current) => {
      if (
        !current.some(
          (item) => latest.has(item.id) && latest.get(item.id)?.content !== item.content
        )
      )
        return current;
      return current.map((item) => latest.get(item.id) ?? item);
    });
  }, [activeCollaboration, currentRun]);

  const previousDefaultsRef = useRef(collaborationDefaults);
  useEffect(() => {
    const previous = previousDefaultsRef.current;
    previousDefaultsRef.current = collaborationDefaults;
    if (activeCollaborationKey) return;
    // Only fields the composer has not diverged from follow defaults updates
    // (for example a late remote sync), so user edits are never clobbered.
    if (permission === previous.permission) setPermission(collaborationDefaults.permission);
    if (modelId === previous.modelId) setModelId(collaborationDefaults.modelId);
    if (thinking === previous.thinking) setThinking(collaborationDefaults.thinking);
    if (speed === previous.speed) setSpeed(collaborationDefaults.speed);
    if (
      pluginCombination.collaborationPluginIds.length === previous.pluginIds.length &&
      pluginCombination.collaborationPluginIds.every(
        (pluginId, index) => pluginId === previous.pluginIds[index]
      ) &&
      pluginCombination.agentOverrides.length === 0
    ) {
      setPluginCombination({
        collaborationPluginIds: collaborationDefaults.pluginIds,
        agentOverrides: []
      });
    }
  }, [activeCollaborationKey, collaborationDefaults]);

  function startNewCollaboration() {
    clearEntryDraft();
    setEntryMode('smart');
    setEntryContext([]);
    composerPreferenceRestoreRef.current = { restored: false, edited: new Set() };
    setCapabilityMode('auto');
    leaveRoutedCollaborationRef.current = Boolean(routeCid);
    setPermission(collaborationDefaults.permission);
    setModelId(collaborationDefaults.modelId);
    setThinking(collaborationDefaults.thinking);
    setSpeed(collaborationDefaults.speed);
    setDraftRuntimeMode(undefined);
    lastScenarioPromptRef.current = undefined;
    setMeetingReady(false);
    setPluginCombination({
      collaborationPluginIds: collaborationDefaults.pluginIds,
      agentOverrides: []
    });
    setActiveCollaborationKey(undefined);
    setInputValue('');
    setAttachments([]);
    setKnowledgeBaseIds([]);
    setSelectedParticipants([]);
    setMessageReferences([]);
    setLifecycleEvents([]);
    startRun.reset();
    const home =
      currentPurpose === 'general'
        ? agentHomePath(location.pathname, searchParams)
        : collaborationPurposeHomePath(currentPurpose);
    if (`${location.pathname}${location.search}` !== home) {
      navigate(home);
    }
  }

  const startNewCollaborationRef = useRef(startNewCollaboration);
  startNewCollaborationRef.current = startNewCollaboration;

  function openWorkspaceCollaboration(collaboration: WorkspaceCollaboration) {
    leaveRoutedCollaborationRef.current = false;
    if (activeCollaboration?.id !== collaboration.id) {
      setKnowledgeBaseIds(collaboration.knowledgeBaseIds ?? []);
      setMessageReferences([]);
      setLifecycleEvents([]);
    }
    setActiveCollaborationKey(collaboration.id);
    const next = collaborationRoutePath(
      collaboration.purpose,
      collaboration.collaborationId,
      searchParams
    );
    if (`${location.pathname}${location.search}` !== next) {
      navigate(next);
    }
  }

  const openWorkspaceCollaborationRef = useRef(openWorkspaceCollaboration);
  openWorkspaceCollaborationRef.current = openWorkspaceCollaboration;

  async function renameWorkspaceCollaboration(collaboration: WorkspaceCollaboration) {
    let current;
    try {
      current = await collaborationsApi.get(collaboration.collaborationId);
    } catch {
      void message.error('无法读取协作名称，请稍后重试');
      return;
    }
    let nextTitle = current.name.trim();
    const nameInput = (error?: string) => (
      <div>
        <Input
          autoFocus
          defaultValue={nextTitle}
          maxLength={160}
          placeholder="输入新的协作名称"
          onChange={(event) => {
            nextTitle = event.target.value;
          }}
        />
        {error ? (
          <p className="collaboration-rename-error" role="alert">
            {error}
          </p>
        ) : null}
      </div>
    );
    const dialog = modal.confirm({
      title: '重命名协作',
      content: nameInput(),
      okText: '保存',
      cancelText: '取消',
      onOk: async () => {
        const title = nextTitle.trim();
        if (!title) {
          dialog.update({ content: nameInput('协作名称不能为空') });
          return Promise.reject(new Error('empty title'));
        }
        dialog.update({ content: nameInput() });
        try {
          await collaborationsApi.rename({
            collaborationId: collaboration.collaborationId,
            name: title,
            expectedVersion: current.version,
            expectedName: current.name
          });
        } catch (error) {
          const code = runErrorCode(error);
          dialog.update({
            content: nameInput(
              code === 'not_found'
                ? '当前暂时无法重命名此协作。输入的名称已保留，请稍后重试。'
                : code.includes('conflict')
                  ? '协作名称已更新，输入内容已保留。请确认最新名称后重试。'
                  : '名称保存失败。输入的名称已保留，请稍后重试。'
            )
          });
          throw error;
        }
        const meta = readCollaborationRailMeta();
        const titles = { ...meta.titles };
        delete titles[collaboration.collaborationId];
        writeCollaborationRailMeta({ ...meta, titles });
        setCollaborations((current) =>
          current.map((item) =>
            item.id === collaboration.id
              ? { ...item, title: collaborationTitle(title), generatedTitle: title }
              : item
          )
        );
        void message.success('已重命名');
        void collaborationHistory.refetch();
        if (activeCollaborationId === collaboration.collaborationId)
          void agentCollaborationQuery.refetch();
      }
    });
    void dialog.then(
      () => undefined,
      () => undefined
    );
  }

  function deleteWorkspaceCollaboration(collaboration: WorkspaceCollaboration) {
    if (!collaborationCanDelete(collaboration)) {
      void message.warning('请先停止当前协作，再删除');
      return;
    }
    modal.confirm({
      title: '删除这个协作？',
      content: '协作消息与运行记录将被永久删除，无法恢复。',
      okText: '删除',
      okButtonProps: { danger: true },
      cancelText: '取消',
      onOk: async () => {
        try {
          await collaborationRunsApi.delete(collaboration.collaborationId);
        } catch (error) {
          const detail = collaborationRequestFeedback(error, '删除结果尚未确认，请刷新列表核对');
          void message.error(detail);
          throw error;
        }
        const titles = { ...readCollaborationRailMeta().titles };
        delete titles[collaboration.collaborationId];
        writeCollaborationRailMeta({ titles });
        setCollaborations((current) => current.filter((item) => item.id !== collaboration.id));
        setHistoryExtraPages((current) =>
          current.filter((item) => item.collaborationId !== collaboration.collaborationId)
        );
        if (activeCollaborationKey === collaboration.id) {
          startNewCollaboration();
        }
        void collaborationHistory.refetch();
        void message.success('已删除');
      }
    });
  }

  function openCopyCollaboration(collaboration: WorkspaceCollaboration) {
    if (!signedIn) {
      requestLogin('missing');
      return;
    }
    if (!collaboration.collaborationId) {
      void message.warning('协作尚未创建完成，请稍后再复制');
      return;
    }
    setCopyTarget(collaboration);
  }

  function applyCopiedCollaboration(result: {
    collaborationId: string;
    name: string;
    purpose: CollaborationPurpose;
    plugins: PluginCombinationView;
    addedCollaboratorCount: number;
    failedCollaboratorCount: number;
    memoryCopyNotice?: string;
  }) {
    const copiedPurpose = parseCollaborationPurpose(result.purpose);
    leaveRoutedCollaborationRef.current = false;
    setCopyTarget(null);
    setPluginCombination(normalizeCombination(result.plugins));
    setInputValue('');
    setAttachments([]);
    setSelectedParticipants([]);
    setMessageReferences([]);
    setLifecycleEvents([]);
    startRun.reset();
    const collaboration: WorkspaceCollaboration = {
      id: result.collaborationId,
      title: collaborationTitle(result.name),
      prompt: '',
      status: 'idle',
      collaborationId: result.collaborationId,
      purpose: copiedPurpose
    };
    const meta = readCollaborationRailMeta();
    writeCollaborationRailMeta({
      ...meta,
      titles: { ...meta.titles, [result.collaborationId]: result.name }
    });
    setCollaborations((current) =>
      [
        collaboration,
        ...current.filter((item) => item.collaborationId !== result.collaborationId)
      ].slice(0, 20)
    );
    setActiveCollaborationKey(collaboration.id);
    const next = collaborationRoutePath(copiedPurpose, result.collaborationId, searchParams);
    if (`${location.pathname}${location.search}` !== next) {
      navigate(next);
    }
    if (result.memoryCopyNotice) void message.warning(result.memoryCopyNotice);
    if (result.failedCollaboratorCount) {
      void message.warning(
        `已复制协作，${result.addedCollaboratorCount} 位协作者添加成功，${result.failedCollaboratorCount} 位添加结果尚未确认`
      );
      return;
    }
    if (!result.memoryCopyNotice) void message.success('已复制协作');
  }

  const renameWorkspaceCollaborationRef = useRef(renameWorkspaceCollaboration);
  renameWorkspaceCollaborationRef.current = renameWorkspaceCollaboration;
  const deleteWorkspaceCollaborationRef = useRef(deleteWorkspaceCollaboration);
  deleteWorkspaceCollaborationRef.current = deleteWorkspaceCollaboration;
  const openCopyCollaborationRef = useRef(openCopyCollaboration);
  openCopyCollaborationRef.current = openCopyCollaboration;
  const registerCollaborationRail = appFrame?.registerCollaborationRail;
  const registerCollaborationRailHeadingActions = appFrame?.registerCollaborationRailHeadingActions;
  const registerNewCollaboration = appFrame?.registerNewCollaboration;

  const collaborationHistoryGroupMenu = (
    <CollaborationHistoryGroupMenu
      className={
        appFrame ? 'app-app-sidebar-collaborations-icon' : 'agent-home-history-heading-action'
      }
      value={historyGroupMode}
      onChange={setHistoryGroupMode}
    />
  );

  function renderCollaborationHistoryItem(collaboration: WorkspaceCollaboration) {
    const run =
      currentRun?.collaborationId === collaboration.collaborationId &&
      currentRun.runId === collaboration.activeRunId
        ? currentRun
        : undefined;
    const status = run?.status ?? collaboration.status;
    return (
      <CollaborationHistoryItem
        key={collaboration.id}
        collaboration={collaboration}
        active={activeCollaboration?.id === collaboration.id}
        running={runningCollaborationIds.has(collaboration.id)}
        waitingApproval={status === 'waiting_approval'}
        waitingInput={status === 'waiting_input'}
        waitingForEvent={
          run
            ? collaborationRunIsWaitingForEvent(run)
            : Boolean(collaboration.waitingForEvent && ['running', 'queued'].includes(status))
        }
        onOpen={() => openWorkspaceCollaborationRef.current(collaboration)}
        onRename={() => renameWorkspaceCollaborationRef.current(collaboration)}
        onCopy={() => openCopyCollaborationRef.current(collaboration)}
        onDelete={() => deleteWorkspaceCollaborationRef.current(collaboration)}
      />
    );
  }

  async function loadMoreHistory() {
    const cursor = historySummaries[historySummaries.length - 1];
    if (!cursor || historyLoadingMore || !historyHasMore) return;
    setHistoryLoadingMore(true);
    try {
      const page = await collaborationRunsApi.list(20, directAgentId, {
        afterUpdatedAt: cursor.updatedAt,
        afterId: cursor.collaborationId
      });
      setHistoryExtraPages((current) => [...current, ...(page.data ?? [])]);
      setHistoryHasMore(Boolean(page.hasMore));
    } catch {
      void message.error('加载更多协作失败，请稍后重试');
    } finally {
      setHistoryLoadingMore(false);
    }
  }

  function renderCollaborationHistoryList() {
    const timeGroups = groupCollaborationsByTime(
      collaborations.map((item) => ({
        ...item,
        updatedAt: item.updatedAt || item.createdAt
      }))
    );
    const participationSections = groupCollaborationsByParticipation(
      collaborations.map((item) => ({
        ...item,
        updatedAt: item.updatedAt || item.createdAt
      })),
      authUser?.id
    );
    return (
      <div className="agent-home-history-list" role="region" aria-label="最近协作列表">
        {collaborations.length ? (
          <>
            {historyGroupMode === 'time'
              ? timeGroups.map((group) => (
                  <section
                    className="agent-home-history-group"
                    key={group.id}
                    aria-label={group.label}
                  >
                    <h3>{group.label}</h3>
                    {group.items.map((collaboration) =>
                      renderCollaborationHistoryItem(collaboration)
                    )}
                  </section>
                ))
              : participationSections.map((section) => (
                  <section
                    className="agent-home-history-group"
                    key={section.id}
                    aria-label={section.label}
                  >
                    <h3>{section.label}</h3>
                    {section.groups.map((group) => (
                      <div
                        className="agent-home-history-subgroup"
                        key={`${section.id}-${group.id}`}
                      >
                        <h4>{group.label}</h4>
                        {group.items.map((collaboration) =>
                          renderCollaborationHistoryItem(collaboration)
                        )}
                      </div>
                    ))}
                  </section>
                ))}
            {historyHasMore ? (
              <button
                className="agent-home-history-more"
                type="button"
                disabled={historyLoadingMore}
                onClick={() => void loadMoreHistory()}
              >
                {historyLoadingMore ? '正在加载…' : '加载更多'}
              </button>
            ) : null}
          </>
        ) : !signedIn ? (
          <GuestAccessEmpty variant="rail" description={t('auth.historyAfterLogin')} />
        ) : collaborationHistory.isLoading ? (
          <p className="agent-home-history-empty">正在加载历史协作…</p>
        ) : collaborationHistory.error ? (
          <p className="agent-home-history-empty">历史协作暂时无法加载</p>
        ) : (
          <p className="agent-home-history-empty">暂无历史协作</p>
        )}
      </div>
    );
  }

  useEffect(() => {
    if (!registerCollaborationRail || !registerNewCollaboration) return undefined;
    registerNewCollaboration(() => startNewCollaborationRef.current());
    registerCollaborationRailHeadingActions?.(collaborationHistoryGroupMenu);
    registerCollaborationRail(
      <section className="agent-home-history-section" aria-labelledby="agent-home-recents">
        {renderCollaborationHistoryList()}
      </section>
    );
    return () => {
      registerNewCollaboration(undefined);
      registerCollaborationRailHeadingActions?.(null);
      registerCollaborationRail(null);
    };
  }, [
    activeCollaboration?.id,
    registerNewCollaboration,
    registerCollaborationRail,
    registerCollaborationRailHeadingActions,
    collaborationHistory.error,
    collaborationHistory.isLoading,
    collaborations,
    signedIn,
    t,
    runningCollaborationIds,
    historyGroupMode,
    historyHasMore,
    historyLoadingMore,
    authUser?.id
  ]);

  async function submitRun(promptOverride?: string, options: SubmitRunOptions = {}) {
    const preserveComposer = options.preserveComposer === true;
    const typedPrompt = (typeof promptOverride === 'string' ? promptOverride : inputValue).trim();
    const expanded = expandComposerTaggedPrompt(typedPrompt);
    if (!preserveComposer && expanded.compact) {
      if (!signedIn) {
        requestLogin('missing');
        return;
      }
      await executeCompactCommandTurn(typedPrompt);
      return;
    }
    if (
      messageSubmissionRef.current ||
      entryResolvingRef.current ||
      startRun.isPending ||
      compactContext.isPending ||
      matterPreparationRef.current
    )
      return;
    const submittedRuntimeMode = selectedRuntimeMode(
      runtimeModeCatalog.data,
      draftRuntimeMode,
      expanded.mode
    );
    if (signedIn && models.error) {
      void message.warning('模型列表加载失败，请重新加载。输入和附件已保留。');
      return;
    }
    if (signedIn && !submittedRuntimeMode) {
      void message.warning('请选择可用的执行机制后发送。输入和附件已保留。');
      void runtimeModeCatalog.refetch();
      return;
    }
    if (selectedMatterContext && matterSelectionStale) {
      void message.warning(
        '该事项当前无法用于推进，请检查访问权限或改为参考背景。输入内容已保留。'
      );
      changeWorkspace('matters');
      return;
    }
    if (restoringRunPlugins) {
      return;
    }
    if (
      !preserveComposer &&
      attachments.some((item) => item.state !== 'ready' || !item.attachment)
    ) {
      void message.warning('请等待附件上传完成，或移除上传失败的附件');
      return;
    }
    const submittedDraft = inputValue;
    const submittedOfficeDrafts = preserveComposer ? [] : officeEditReferences;
    const submittedComposerAttachments = preserveComposer ? [] : attachments;
    const submittedAttachments =
      options.attachments ??
      (preserveComposer
        ? []
        : attachments.flatMap((item) => (item.attachment ? [item.attachment] : [])));
    const usableOfficeReferences = preserveComposer
      ? []
      : officeEditReferences.map((reference) => ({
          ...reference,
          annotations: reference.annotations.flatMap((item) => {
            const text = item.text.trim();
            return text ? [{ ...item, text }] : [];
          })
        }));
    const usableOfficeAnnotationCount = usableOfficeReferences.reduce(
      (count, reference) => count + reference.annotations.length,
      0
    );
    const prompt =
      expanded.modelMessage ||
      (!preserveComposer && officeEditReferences.length && usableOfficeAnnotationCount
        ? `请根据 ${usableOfficeAnnotationCount} 条批注修改所选内容。`
        : !preserveComposer && officeEditReferences.length
          ? '请参考这些文档选区，继续当前任务。'
          : submittedAttachments.length
            ? ATTACHMENT_ONLY_MESSAGE
            : !preserveComposer && messageReferences.length
              ? '请结合引用消息继续当前任务。'
              : '');
    if (!prompt) return;
    const visiblePrompt = options.userMessage?.trim() || typedPrompt || prompt;
    if (!signedIn) {
      requestLogin('missing');
      return;
    }

    let preparedMatterContext: MatterRunContextRequest | undefined;
    let routedCollaborationId = '';
    let entryDecision: EntryRoutingDecision | undefined;
    let submittedEntryContext: EntryContextRef[] = [];
    let entryScene: EntryRoutingDecision['scene'] = 'general';
    const isHomeEntry =
      !activeCollaboration?.collaborationId &&
      !routeCid &&
      !experience &&
      !selectedMatterContext &&
      !preserveComposer;
    if (isHomeEntry && entryMode === 'explicit') {
      if (
        !entryContext.length &&
        !knowledgeBaseIds.length &&
        !submittedAttachments.length &&
        !usableOfficeReferences.length &&
        !messageReferences.length
      ) {
        setEntryContextOpen(true);
        void message.info('请先选择上下文，或添加本次需要参考的文件。');
        return;
      }
      submittedEntryContext = entryContext.map(({ kind, id }) => ({ kind, id }));
    }
    if (
      isHomeEntry &&
      entryMode === 'smart' &&
      !directAgentTargetId &&
      !usableOfficeReferences.length
    ) {
      const fingerprint = JSON.stringify({
        prompt,
        model: composerModelId,
        attachments: submittedAttachments.map((item) => item.id),
        knowledgeBaseIds,
        pluginCombination,
        participants: selectedParticipants,
        runtimeMode: submittedRuntimeMode
      });
      if (entryResolutionRef.current?.fingerprint !== fingerprint) {
        entryResolutionRef.current = { fingerprint, key: `entry:${createLocalKey('request')}` };
      }
      const attempt = entryResolutionRef.current;
      entryResolvingRef.current = true;
      setEntryResolving(true);
      try {
        const decision = await prepareEntry(
          {
            goal: prompt,
            requestKey: attempt.key,
            modelPreference: composerModelId
          },
          attempt.decision
        );
        if (!decision) return;
        attempt.decision = decision;
        entryDecision = decision;
        if (decision.target)
          setEntryAdmission({ goal: visiblePrompt, phase: 'admitting', decision });
        entryScene = decision.scene;
        submittedEntryContext = decision.context;
        if (decision.target?.kind === 'matter') {
          if (!attempt.collaborationId) {
            attempt.collaborationId = (
              await mattersApi.openCollaboration(decision.target.id)
            ).collaborationId;
          }
          routedCollaborationId = attempt.collaborationId;
          preparedMatterContext = await prepareMatterRunSelection(
            { matterId: decision.target.id, referenceOnly: true },
            routedCollaborationId,
            mattersApi
          );
        } else if (decision.target?.kind === 'collaboration') {
          routedCollaborationId = decision.target.id;
        }
      } catch (error) {
        setEntryAdmission(undefined);
        void message.error(
          error instanceof Error ? error.message : '智能入口暂时无法判断，请重试或选择新建协作。'
        );
        return;
      } finally {
        entryResolvingRef.current = false;
        setEntryResolving(false);
      }
    }
    const continuingActiveMatter =
      currentRun?.presentation.lifecycle !== 'terminal' &&
      currentRun?.matterSelection?.matterId === selectedMatterContext?.matterId &&
      currentRun?.matterSelection?.referenceOnly === selectedMatterContext?.referenceOnly;
    if (selectedMatterContext && !continuingActiveMatter) {
      matterPreparationRef.current = true;
      try {
        preparedMatterContext = await prepareMatterRunSelection(
          selectedMatterContext,
          activeCollaborationId ?? '',
          mattersApi
        );
      } catch (error) {
        void message.warning(
          error instanceof Error ? error.message : '事项暂时无法核对，输入内容已保留。'
        );
        changeWorkspace('matters');
        return;
      } finally {
        matterPreparationRef.current = false;
      }
    }

    if (
      activeCollaboration?.activeRunId &&
      currentRun?.runId === activeCollaboration.activeRunId &&
      currentRun.presentation.lifecycle === 'terminal'
    ) {
      const previousTurn: CollaborationRunHistoryItemView = {
        ...currentRun,
        message: activeCollaboration.prompt
      };
      setLocalRunHistory((current) => ({
        ...current,
        [activeCollaboration.collaborationId]: mergeRunHistory(
          current[activeCollaboration.collaborationId] ?? [],
          [previousTurn]
        )
      }));
    }

    const collaborationKey = activeCollaboration?.id ?? createLocalKey('collaboration');
    const preparingRelatedEntry = isHomeEntry && Boolean(entryDecision?.target);
    if (!preserveComposer) transcriptScroll.jumpToLatest();
    const existingCollaborationId =
      activeCollaboration?.collaborationId || routeCid || routedCollaborationId;
    const collaboration: WorkspaceCollaboration = {
      ...(activeCollaboration ?? {
        id: collaborationKey,
        prompt: visiblePrompt,
        collaborationId: existingCollaborationId,
        purpose: currentPurpose
      }),
      title:
        activeCollaboration?.title ||
        entryDecision?.targetInfo?.title ||
        collaborationTitle(visiblePrompt),
      prompt: visiblePrompt,
      activeRunId: undefined,
      status: 'launching',
      waitingForEvent: false,
      createStreaming: true,
      streamedSnapshot: undefined,
      attachments: submittedAttachments,
      knowledgeBaseIds: [...knowledgeBaseIds],
      participation: activeCollaboration?.participation ?? 'initiated',
      createdByUserId: activeCollaboration?.createdByUserId ?? authUser?.id,
      updatedAt: new Date().toISOString()
    };
    creatingCollaborationKeyRef.current = collaborationKey;
    if (preparingRelatedEntry)
      setEntryAdmission({ goal: visiblePrompt, phase: 'admitting', decision: entryDecision });
    if (!activeCollaboration) {
      setCollaborations((current) => [collaboration, ...current].slice(0, 8));
      if (!preparingRelatedEntry) setActiveCollaborationKey(collaborationKey);
    }

    const submittedMessageReferences = preserveComposer ? [] : messageReferences;
    const submittedOfficeReferences = usableOfficeReferences;
    if (submittedOfficeReferences.length)
      snapshotOfficeReviewAnnotations?.(submittedOfficeReferences);
    messageSubmissionRef.current = true;
    try {
      const explicitAgentId = options.agentId?.trim();
      const taskInput = buildAgentMessageInput({
        prompt: submittedOfficeReferences.length
          ? officeAgentEditMessage(prompt, submittedOfficeReferences)
          : prompt,
        selectedParticipants:
          submittedOfficeReferences.length || explicitAgentId ? [] : selectedParticipants,
        messageReferences: submittedMessageReferences
      });
      const selectedAgentIds = explicitAgentId
        ? []
        : expanded.agentNames.length
          ? resolveComposerAgentIds(expanded.agentNames, selectedParticipants, catalogAgents)
          : selectedParticipants.map((item) => item.id);
      const selectedAgentCount = selectedAgentIds.length;
      const targetAgentId = explicitAgentId || directAgentTargetId;
      const knowledgeGrant = knowledgeSelectionGrant(knowledgeBaseIds);
      const resourceGrants = [
        ...officeAgentGrants(submittedOfficeReferences.map((reference) => reference.selection)),
        ...(knowledgeGrant ? [knowledgeGrant] : [])
      ];
      const runRequest = {
        message: taskInput,
        ...(matterRunSelection?.collaborationId === existingCollaborationId &&
        !matterRunSelection.context
          ? { clearMatterContext: true }
          : {}),
        ...(submittedEntryContext.length ? { entryContext: submittedEntryContext } : {}),
        ...(isHomeEntry && entryMode === 'smart' && submittedEntryContext.length
          ? { contextPolicy: 'smart' as const }
          : {}),
        ...(entryScene !== 'general' ? { entryScene } : {}),
        ...(!existingCollaborationId && !experience && entryMode === 'explicit'
          ? { contextPolicy: entryMode }
          : {}),
        ...(options.source ? { source: options.source } : {}),
        ...(options.planRef ? { planRef: options.planRef } : {}),
        ...(taskInput !== visiblePrompt ? { userMessage: visiblePrompt } : {}),
        ...(submittedRuntimeMode
          ? {
              // Older API processes require the catalog revision during a rolling update.
              // Current servers resolve the identity and pin their current revision.
              runtimeMode: {
                id: submittedRuntimeMode.id,
                revision: submittedRuntimeMode.revision
              }
            }
          : {}),
        ...(submittedAttachments.length
          ? { attachmentIds: submittedAttachments.map((item) => item.id) }
          : {}),
        ...(resourceGrants.length ? { grants: resourceGrants } : {}),
        ...(targetAgentId ? { agentId: targetAgentId } : {}),
        ...(!submittedOfficeReferences.length && selectedAgentIds.length
          ? { agentIds: selectedAgentIds }
          : {}),
        ...(existingCollaborationId ? { collaborationId: existingCollaborationId } : {}),
        ...(preparedMatterContext ? { matterContext: preparedMatterContext } : {}),
        ...(!existingCollaborationId && currentPurpose !== 'general'
          ? { purpose: currentPurpose }
          : {}),
        failurePolicy: 'replan',
        maxAgents: targetAgentId ? 1 : selectedAgentCount || 8,
        maxParallelism: targetAgentId
          ? 1
          : selectedAgentCount
            ? Math.min(selectedAgentCount, 3)
            : 3,
        maxReplans: 5,
        permissionMode: permission,
        modelPreference: composerModelId,
        thinkingEffort: thinking,
        speedPreference: speed,
        ...(Object.keys(effectiveModelParameters).length
          ? {
              modelParameters: effectiveModelParameters,
              modelParameterProfileRevision: selectedModelParameterProfile?.revision
            }
          : {}),
        capabilityMode: submittedOfficeReferences.length ? 'manual' : capabilityMode,
        plugins: submittedOfficeReferences.length
          ? { collaborationPluginIds: ['keeco.office.office'], agentOverrides: [] }
          : normalizeCombination(pluginCombination)
      } as const;
      const fingerprint = JSON.stringify(runRequest);
      if (admissionIdentityRef.current?.fingerprint !== fingerprint) {
        admissionIdentityRef.current = {
          fingerprint,
          requestKey: `app-run:${createLocalKey('request')}`
        };
      }
      const admitted = await startRun.mutateAsync({
        ...runRequest,
        requestKey: admissionIdentityRef.current.requestKey
      });
      if (isHomeEntry) setActiveCollaborationKey(collaborationKey);
      if (preparedMatterContext) saveWorkingMatter(admitted.collaborationId, preparedMatterContext);
      if (isHomeEntry) clearEntryDraft();
      admissionIdentityRef.current = undefined;
      entryResolutionRef.current = undefined;
      if (!preserveComposer) {
        setInputValue((current) => (current === submittedDraft ? '' : current));
        setAttachments((current) =>
          current.filter((item) => !submittedComposerAttachments.includes(item))
        );
        setMessageReferences((current) =>
          current.filter((item) => !submittedMessageReferences.includes(item))
        );
        setOfficeEditReferences((current) =>
          current.filter((item) => !submittedOfficeDrafts.includes(item))
        );
        setAttachmentPreviewUrls((current) => {
          const next = { ...current };
          submittedComposerAttachments.forEach((item) => {
            if (item.attachment?.id && item.previewUrl) next[item.attachment.id] = item.previewUrl;
          });
          return next;
        });
      }
      if ('inputId' in admitted) {
        if (routedCollaborationId)
          navigate(agentCollaborationPath(routedCollaborationId, new URLSearchParams()));
        rememberRunUserInput(
          admitted,
          visiblePrompt,
          options.source ?? 'composer',
          submittedAttachments
        );
        if (creatingCollaborationKeyRef.current === collaborationKey)
          creatingCollaborationKeyRef.current = undefined;
        return admitted;
      }
      setLifecycleEvents([]);
      const admittedCollaborationId = admitted.collaborationId;
      setCollaborations((current) =>
        current.map((item) =>
          item.id === collaborationKey
            ? {
                ...item,
                prompt: visiblePrompt,
                attachments: submittedAttachments,
                activeRunId: admitted.runId,
                status: admitted.status,
                waitingForEvent: collaborationRunIsWaitingForEvent(
                  admitted as CollaborationRunView
                ),
                collaborationId: admittedCollaborationId,
                createStreaming: false,
                streamedSnapshot: admitted as CollaborationRunView
              }
            : item
        )
      );
      if (admittedCollaborationId) {
        const next = collaborationRoutePath(
          collaboration.purpose,
          admittedCollaborationId,
          searchParams
        );
        if (`${location.pathname}${location.search}` !== next) {
          navigate(next);
        }
      }
      if (creatingCollaborationKeyRef.current === collaborationKey)
        creatingCollaborationKeyRef.current = undefined;
      return admitted;
    } catch (error) {
      if (submittedOfficeReferences.length)
        rollbackOfficeReviewAnnotations?.(submittedOfficeReferences);
      if (!preserveComposer) {
        setOfficeEditReferences((current) => [
          ...current,
          ...submittedOfficeDrafts.filter(
            (reference) => !current.some((item) => item.id === reference.id)
          )
        ]);
      }
      const pluginSelectionRejected = runErrorCode(error) === 'plugin_assembly_invalid';
      const modeSelectionRejected = runErrorCode(error) === 'runtime_mode_unavailable';
      const selectionRejected = pluginSelectionRejected || modeSelectionRejected;
      if (pluginSelectionRejected) {
        void message.warning(
          collaborationRequestFeedback(error, '本次发送结果尚未确认，输入和附件已保留。')
        );
      }
      if (modeSelectionRejected) {
        setDraftRuntimeMode(submittedRuntimeMode);
        void runtimeModeCatalog.refetch();
        void message.warning(
          collaborationRequestFeedback(error, '本次发送结果尚未确认，输入和附件已保留。')
        );
      }
      const admissionCancelled = runErrorCode(error) === 'collaboration_runtime_cancelled';
      setCollaborations((current) => {
        if (activeCollaboration) return current;
        if (preparingRelatedEntry) return current.filter((item) => item.id !== collaborationKey);
        if (selectionRejected) {
          return activeCollaboration
            ? current.map((item) => (item.id === collaborationKey ? activeCollaboration : item))
            : current.filter((item) => item.id !== collaborationKey);
        }
        return current.map((item) =>
          item.id === collaborationKey
            ? {
                ...item,
                status: 'unconfirmed',
                createStreaming: false
              }
            : item
        );
      });
      if (selectionRejected && !activeCollaboration) setActiveCollaborationKey(undefined);
      if (!selectionRejected && !admissionCancelled)
        void message.warning(
          collaborationRequestFeedback(error, '发送结果尚未确认，请重试核对。输入和附件已保留。')
        );
      if (creatingCollaborationKeyRef.current === collaborationKey)
        creatingCollaborationKeyRef.current = undefined;
    } finally {
      setEntryAdmission(undefined);
      messageSubmissionRef.current = false;
    }
  }

  async function executeCompactCommandTurn(content: string) {
    if (!activeCollaborationId) {
      void message.info('当前还没有可压缩的协作上下文');
      return;
    }
    const collaborationId = activeCollaborationId;
    const turnId = createLocalKey('command');
    const handlingId = `${turnId}:handle`;
    const turn: ComposerCommandTurnView = {
      id: turnId,
      collaborationId,
      content,
      process: [
        { id: `${turnId}:issue`, verb: '发出', object: '压缩', status: 'succeeded' },
        { id: handlingId, verb: '整理', object: '协作上下文', status: 'running' }
      ]
    };
    setComposerCommandTurns((current) => [...current, turn]);
    if (content === inputValue.trim()) setInputValue('');
    if (busy || compactContext.isPending) {
      setComposerCommandTurns((current) =>
        patchComposerCommandHandling(current, turnId, {
          status: 'failed',
          outcome: '当前轮未结束'
        })
      );
      return;
    }
    try {
      const result = await compactContext.mutateAsync(collaborationId);
      void collaborationMemory.refetch();
      setComposerCommandTurns((current) =>
        patchComposerCommandHandling(current, turnId, compactCommandHandlingOutcome(result))
      );
    } catch (error) {
      setComposerCommandTurns((current) =>
        patchComposerCommandHandling(
          current,
          turnId,
          compactCommandHandlingOutcome(undefined, runErrorCode(error))
        )
      );
    }
  }

  async function requestCancel() {
    const runId = activeCollaboration?.activeRunId;
    if (!runId || !activeRunCollaborationId) {
      if (startRun.isPending) startRun.cancelAdmission();
      return;
    }
    if (cancelRun.isPending) return;
    try {
      await cancelRun.mutateAsync({
        collaborationId: activeRunCollaborationId,
        runId
      });
    } catch (error) {
      message.warning(
        collaborationRequestFeedback(error, '取消结果尚未确认，请核对最新状态后重试')
      );
    }
  }

  async function requestStopWaiting(run: CollaborationRunView) {
    if (
      run.runId !== activeCollaboration?.activeRunId ||
      run.collaborationId !== activeRunCollaborationId
    )
      return;
    await requestCancel();
  }

  async function requestPause() {
    const runId = activeCollaboration?.activeRunId;
    if (!runId || !activeRunCollaborationId || pauseControlPending) return;
    try {
      await pauseRun.mutateAsync({
        collaborationId: activeRunCollaborationId,
        runId
      });
    } catch (error) {
      message.warning(
        collaborationRequestFeedback(error, '暂停结果尚未确认，请核对最新状态后重试')
      );
    }
  }

  async function requestContinue() {
    const runId = activeCollaboration?.activeRunId;
    if (!runId || !activeRunCollaborationId || pauseControlPending) return;
    try {
      await continueRun.mutateAsync({
        collaborationId: activeRunCollaborationId,
        runId
      });
    } catch (error) {
      message.warning(
        collaborationRequestFeedback(error, '继续执行结果尚未确认，请核对最新状态后重试')
      );
    }
  }

  async function requestResume() {
    if (!currentRun || !runAllowsAction(currentRun, 'resume') || recoveryControlPending) return;
    try {
      await resumeRun.mutateAsync({
        collaborationId: currentRun.collaborationId,
        runId: currentRun.runId
      });
    } catch (error) {
      message.warning(
        collaborationRequestFeedback(error, '恢复结果尚未确认，请核对最新状态后重试')
      );
    }
  }

  async function requestRetry() {
    if (!currentRun || !runAllowsAction(currentRun, 'retry') || recoveryControlPending) return;
    try {
      await retryRun.mutateAsync({
        collaborationId: currentRun.collaborationId,
        runId: currentRun.runId
      });
    } catch (error) {
      message.warning(
        collaborationRequestFeedback(error, '重试结果尚未确认，请核对最新状态后重试')
      );
    }
  }

  async function copyCollaborationMessage(content: string) {
    const copied = await copyTextToClipboard(content);
    if (copied) message.success('已复制到剪贴板');
    else message.error('复制失败，请手动复制');
  }

  function editCollaborationMessage(content: string) {
    setInputValue(content);
    focusComposerAtEnd(content);
  }

  function toggleMessageReference(reference: ComposerMessageReference) {
    setMessageReferences((current) =>
      current.some((item) => item.id === reference.id)
        ? current.filter((item) => item.id !== reference.id)
        : [...current, reference]
    );
  }

  function handleCollaborationContentScroll() {
    const content = taskContentRef.current;
    if (!content || !content.clientHeight) return;
    transcriptScroll.onScroll();
    const threshold =
      content.getBoundingClientRect().top + Math.min(content.clientHeight * 0.28, 160);
    const userMessages = [...content.querySelectorAll<HTMLElement>('[data-user-message-id]')];
    let nearest = userMessages[0];
    userMessages.forEach((candidate) => {
      if (candidate.getBoundingClientRect().top <= threshold) nearest = candidate;
    });
    const nearestID = nearest?.dataset.userMessageId;
    if (nearestID) setActiveUserMessageId(nearestID);
  }

  function scrollToUserMessage(messageID: string) {
    const content = taskContentRef.current;
    if (!content) return;
    const target = [...content.querySelectorAll<HTMLElement>('[data-user-message-id]')].find(
      (candidate) => candidate.dataset.userMessageId === messageID
    );
    if (!target) return;
    const reduceMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;
    transcriptScroll.pauseFollowing();
    target.scrollIntoView({ behavior: reduceMotion ? 'auto' : 'smooth', block: 'start' });
    setActiveUserMessageId(messageID);
  }

  function scrollToAssistantMessage(messageID: string) {
    const content = taskContentRef.current;
    if (!content) return;
    const target =
      content.querySelector<HTMLElement>(
        `[data-assistant-message-id="${CSS.escape(messageID)}"]`
      ) ?? document.getElementById(messageID);
    if (!target) return;
    const reduceMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;
    transcriptScroll.pauseFollowing();
    openCollaborationTranscriptDetails(target);
    target.scrollIntoView({ behavior: reduceMotion ? 'auto' : 'smooth', block: 'start' });
  }

  function handleCollaborationSearchSelect(item: CollaborationWorkspaceSearchItem) {
    if (item.kind === 'userMessage') {
      changeWorkspace('messages');
      setPendingMessageLocate({ kind: 'userMessage', id: item.id });
      return;
    }
    if (item.kind === 'agentMessage') {
      changeWorkspace('messages');
      setPendingMessageLocate({ kind: 'agentMessage', id: item.id });
      return;
    }
    if (item.kind === 'collaborator') {
      changeWorkspace('members');
      return;
    }
    if (item.kind === 'artifact') {
      const reference = sideItems.references.find((entry) => entry.id === item.id);
      changeWorkspace('artifacts');
      if (reference) openReference(reference);
      return;
    }
    changeWorkspace('memory');
  }

  function focusComposerAtEnd(value: string) {
    window.setTimeout(() => {
      const input = composerInputRef.current;
      if (!input) return;
      input.focus();
      input.setSelectionRange(value.length, value.length);
    }, 0);
  }

  async function decideApprovalRequest(approved: boolean) {
    if (!approvalRequest || !currentRun || approvalSubmissionRef.current) return;
    approvalSubmissionRef.current = true;
    setApprovalSubmissionError(undefined);
    const action = approved ? approvalRequest.approve : approvalRequest.reject;
    try {
      await decideApproval.mutateAsync({
        collaborationId: currentRun.collaborationId,
        runId: currentRun.runId,
        body: {
          interactionId: approvalRequest.interactionId,
          approved,
          decisionKey: action.decisionKey,
          decisionDigest: action.decisionDigest,
          expectedVersion: approvalRequest.expectedVersion
        }
      });
    } catch (error) {
      const detail = collaborationRequestFeedback(
        error,
        '授权决定的处理结果尚未确认，请核对最新状态后重试'
      );
      setApprovalSubmissionError({ id: approvalRequest.interactionId, message: detail });
    } finally {
      approvalSubmissionRef.current = false;
    }
  }

  async function provideRequestedInput(
    request: CollaborationRunInputRequestView,
    answerOverride?: string,
    options: Pick<
      ProvideCollaborationRunInputRequest,
      'attachmentIds' | 'source' | 'userMessage' | 'grants' | 'result'
    > = {}
  ): Promise<boolean> {
    if (!currentRun || provideInput.isPending || inputSubmissionRef.current) return false;
    const answer = (answerOverride ?? inputDrafts[request.interactionId] ?? '').trim();
    if (!answer) return false;
    inputSubmissionRef.current = true;
    setInputSubmissionId(request.interactionId);
    setInputSubmissionErrors((current) => ({ ...current, [request.interactionId]: '' }));
    try {
      await provideInput.mutateAsync({
        collaborationId: currentRun.collaborationId,
        runId: currentRun.runId,
        body: {
          ...options,
          source: options.source,
          interactionId: request.interactionId,
          answer,
          expectedVersion: request.expectedVersion
        }
      });
      setInputDrafts((current) => {
        const next = { ...current };
        delete next[request.interactionId];
        return next;
      });
      return true;
    } catch (error) {
      const detail = collaborationRequestFeedback(
        error,
        '补充信息的处理结果尚未确认，请核对最新状态后重试'
      );
      setInputSubmissionErrors((current) => ({ ...current, [request.interactionId]: detail }));
      return false;
    } finally {
      inputSubmissionRef.current = false;
      setInputSubmissionId(undefined);
    }
  }

  function exportCollaborationRecord() {
    if (!activeCollaboration) return;
    const text = taskContentRef.current?.innerText || taskContentRef.current?.textContent || '';
    const blob = new Blob(['# ' + activeCollaboration.title + '\n\n' + text], {
      type: 'text/markdown;charset=utf-8'
    });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = activeCollaboration.title.replace(/[\\/:*?"<>|]/g, '-') + '.md';
    link.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  function applyQuickAction(prompt: string) {
    setInputValue(prompt);
    window.setTimeout(() => composerInputRef.current?.focus(), 0);
  }

  function applyScenarioShortcut(scenario: CollaborationScenario) {
    const mechanism = runtimeModeCatalog.data?.items.find(
      (item) => item.packageKey === scenario.mechanismPackage && item.available
    );
    if (mechanism) setDraftRuntimeMode(mechanism);
    setThinking(scenario.thinking);
    setMeetingReady(Boolean(scenario.recording));
    const previousPrompt = lastScenarioPromptRef.current;
    setInputValue((current) =>
      fillScenarioPrompt(
        mechanism ? removeComposerModeTags(current) : current,
        scenario.prompt,
        previousPrompt
      )
    );
    lastScenarioPromptRef.current = scenario.prompt;
    window.setTimeout(() => {
      const input = composerInputRef.current;
      input?.focus();
      input?.setSelectionRange(input.value.length, input.value.length);
    }, 0);
  }

  function openAutomationReview(candidate: string, idempotencyKey: string) {
    if (!candidate.trim()) return;
    if (!authUser?.id || !authUser.tenantId) {
      void message.error('当前工作空间信息尚未加载，请刷新后重试');
      return;
    }
    if (!automationCollaborationId) return;
    setAutomationDraft({
      candidate,
      idempotencyKey,
      tenantId: authUser.tenantId,
      userId: authUser.id,
      collaborationId: automationCollaborationId
    });
  }

  function confirmSuggestedAutomation() {
    const candidate = automationSuggestion?.candidates[automationSuggestionIndex];
    if (!candidate) return;
    openAutomationReview(
      candidate,
      collaborationAutomationIdempotencyKey(
        automationSuggestion.runId,
        `candidate-${automationSuggestionIndex}`
      )
    );
  }

  async function handleAttachments(files?: File[] | FileList | null) {
    const selected = Array.from(files ?? []);
    if (!selected.length) return;
    if (!signedIn) {
      requestLogin('missing');
      return;
    }
    const availableSlots = Math.max(0, MAX_ATTACHMENTS_PER_MESSAGE - attachments.length);
    const accepted = selected.slice(0, availableSlots);
    if (accepted.length < selected.length) {
      void message.warning(`每轮最多添加 ${MAX_ATTACHMENTS_PER_MESSAGE} 个附件`);
    }
    const candidates = accepted.flatMap((file) => {
      if (file.size > AGENT_COMPOSER_MAX_ATTACHMENT_BYTES) {
        void message.error(`${file.name} 文件过大，无法上传`);
        return [];
      }
      return [
        {
          localId: createLocalKey('attachment'),
          name: file.name,
          mediaType: file.type || 'application/octet-stream',
          sizeBytes: file.size,
          state: 'uploading' as const,
          previewUrl: composerAttachmentPreviewUrl(file),
          file
        }
      ];
    });
    setAttachments((current) => [
      ...current,
      ...candidates.map((candidate) => ({
        localId: candidate.localId,
        name: candidate.name,
        mediaType: candidate.mediaType,
        sizeBytes: candidate.sizeBytes,
        state: candidate.state,
        previewUrl: candidate.previewUrl
      }))
    ]);
    await Promise.all(
      candidates.map(async (candidate) => {
        try {
          const uploaded = await uploadAttachment.mutateAsync(candidate.file);
          setAttachments((current) =>
            current.map((item) =>
              item.localId === candidate.localId
                ? {
                    ...item,
                    name: uploaded.name,
                    mediaType: uploaded.mediaType,
                    sizeBytes: uploaded.sizeBytes,
                    state: 'ready',
                    attachment: uploaded,
                    error: undefined
                  }
                : item
            )
          );
        } catch (error) {
          const uploadError = attachmentErrorText(error);
          void message.error(`${candidate.name}：${uploadError}`);
          setAttachments((current) =>
            current.map((item) =>
              item.localId === candidate.localId
                ? { ...item, state: 'error', error: uploadError }
                : item
            )
          );
        }
      })
    );
  }

  function removeAttachment(localId: string) {
    setAttachments((current) => current.filter((item) => item.localId !== localId));
  }

  function openAttachment(attachment: AgentAttachmentView) {
    if (isPreviewableFormat(documentFormatOf(attachment.name, attachment.mediaType))) {
      const documentId = sideItems.references.find(
        (item) => item.attachment?.id === attachment.id
      )?.officeDocumentId;
      openOfficePreview({
        ...(documentId ? { documentId } : { attachmentId: attachment.id }),
        name: attachment.name
      });
      return;
    }
    closeOfficePreview?.();
    if (activeCollaboration) {
      setWorkspaceView('messages');
      setWorkspaceExplicitOpen(true);
      setHeaderOverlay('reference');
    }
    setPreviewTarget({
      id: attachment.id,
      kind: 'upload',
      title: attachment.name,
      mediaType: attachment.mediaType,
      sizeBytes: attachment.sizeBytes,
      attachment,
      content:
        attachment.status === 'partial' && attachment.extractedCharacters === 0
          ? undefined
          : (attachment.preview ?? attachment.content)
    });
  }

  function openReference(item: CollaborationReferenceItem) {
    setWorkspaceView('messages');
    setWorkspaceExplicitOpen(true);
    setHeaderOverlay('reference');
    if (isOfficeDocumentArtifact(item) && (item.officeDocumentId || item.attachment)) {
      closeWorkspace();
      openOfficePreview({
        ...(item.officeDocumentId
          ? { documentId: item.officeDocumentId }
          : { attachmentId: item.attachment!.id }),
        name: item.title
      });
      return;
    }
    closeOfficePreview?.();
    setPreviewTarget(item);
  }

  useEffect(() => {
    if (!signedIn) return;
    const files = initialLaunchFilesRef.current;
    if (!files?.length) return;
    initialLaunchFilesRef.current = undefined;
    void handleAttachments(files).finally(() => setLaunchFilesReady(true));
  }, [signedIn]);

  useEffect(() => {
    if (
      !sendOnArrivalRef.current ||
      !signedIn ||
      !launchFilesReady ||
      models.isLoading ||
      models.error ||
      !resolvedRuntimeMode ||
      restoringRunPlugins ||
      attachments.some((item) => item.state !== 'ready' || !item.attachment)
    )
      return;
    sendOnArrivalRef.current = false;
    navigate(
      { pathname: location.pathname, search: location.search },
      {
        replace: true,
        state: { ...location.state, sendOnArrival: false }
      }
    );
    void submitRun();
  }, [
    signedIn,
    launchFilesReady,
    models.isLoading,
    models.error,
    resolvedRuntimeMode,
    restoringRunPlugins,
    attachments
  ]);

  // Information collection belongs to the assistant's durable interaction.
  // The main composer independently publishes ordinary conversation messages.
  // Each pending card owns its draft/submitting/error state by interaction
  // identity; parallel questions stay independent and settled cards render
  // from the backend's readonly history.
  const renderLiveInteraction = (item: CollaborationInteractionItem) => {
    if (item.state !== 'pending') {
      return <CollaborationInteractionMessage item={item} />;
    }
    if (item.interactionKind === 'approval') {
      const pendingApproval = approvalRequest;
      const request = item.request as CollaborationRunApprovalRequestView | undefined;
      if (!request || !pendingApproval || request.interactionId !== pendingApproval.interactionId) {
        return <CollaborationInteractionMessage item={item} />;
      }
      return (
        <AgentApprovalCard
          request={pendingApproval}
          pending={decideApproval.isPending}
          error={
            approvalSubmissionError?.id === pendingApproval.interactionId
              ? approvalSubmissionError.message
              : undefined
          }
          goalTitle={currentRun?.goal.title}
          goalOutcome={currentRun?.goal.outcome}
          steps={currentRun?.steps
            .filter((step) =>
              pendingApproval.stepId
                ? step.id === pendingApproval.stepId
                : step.status === 'running' ||
                  (!currentRun.steps.some((item) => item.status === 'running') &&
                    step.status === 'pending')
            )
            .map((step) => ({
              agentName: step.agentName,
              role: step.role
            }))}
          onDecide={(_action, approved) => void decideApprovalRequest(approved)}
        />
      );
    }
    const request = item.request as CollaborationRunInputRequestView | undefined;
    if (
      !request ||
      !inputRequests.some((pending) => pending.interactionId === request.interactionId)
    ) {
      return <CollaborationInteractionMessage item={item} />;
    }
    const sequenceIndex = inputRequestSequence.ids.indexOf(request.interactionId);
    const step = sequenceIndex >= 0 ? sequenceIndex + 1 : 1;
    const total = Math.max(inputRequestSequence.ids.length, inputRequests.length);
    return (
      <div className="agent-input-request-stack">
        <CollaborationInteractionMessage
          key={request.interactionId}
          item={item}
          value={inputDrafts[request.interactionId] ?? ''}
          pending={inputSubmissionId === request.interactionId}
          error={inputSubmissionErrors[request.interactionId]}
          inputProgress={{ step, total }}
          onChange={(nextValue) =>
            setInputDrafts((current) => ({
              ...current,
              [request.interactionId]: nextValue
            }))
          }
          onInputSubmit={() => void provideRequestedInput(request)}
          onInputSubmitAnswer={(answer) => void provideRequestedInput(request, answer)}
          onInputResult={(answer, result) =>
            void provideRequestedInput(request, answer, {
              result,
              source: 'form'
            })
          }
        />
        <span className="sr-only" aria-live="polite">
          {inputSubmissionId === request.interactionId ? '正在提交补充信息' : ''}
        </span>
      </div>
    );
  };
  // Correctable matter tags on chat messages; assignments only ever target
  // matters already bound to this collaboration.
  const boundMatterOptions = (selectedMatterQuery.data?.matters ?? []).map((item) => ({
    matterId: item.matter.matterId,
    title: item.matter.title
  }));
  const messageAssignments = messageAssignmentsQuery.data?.data ?? [];
  const renderMessageMatterTags = activeCollaborationId
    ? (messageId: string) =>
        boundMatterOptions.length ? (
          <CollaborationMessageMatter
            messageId={messageId}
            collaborationId={activeCollaborationId}
            assignments={messageAssignments}
            boundMatters={boundMatterOptions}
            onAssign={(input) => {
              void assignMessages.mutateAsync(input).catch(() => {
                void message.warning('归属暂时未能保存，请重试。');
              });
            }}
          />
        ) : null
    : undefined;

  const prefillSuggestion = (suggestion: string) => {
    setInputValue(suggestion);
    composerInputRef.current?.focus();
  };

  const workspaceContent = (
    <WorkComponentHost
      collaborationId={activeCollaboration?.collaborationId}
      onAnalyze={prefillSuggestion}
      className="agent-document-workspace"
      sectionRef={documentSplit.ref}
      style={documentSplit.style}
      data-document-layout={documentSplit.mode}
      aria-label="协作与文档工作区"
    >
      <OfficePreviewDock resize={documentSplit.resize} />
      <div className="agent-document-conversation">
        <EntryPreparation
          state={entryAdmission ?? entryPreparationState}
          onChoose={chooseEntry}
          onCancelAdmission={startRun.isPending ? () => startRun.cancelAdmission() : undefined}
          onSelectContext={() => {
            chooseEntry('cancel');
            setEntryMode('explicit');
            setEntryContextOpen(true);
          }}
        />
        <main
          ref={workspaceViewport.ref}
          data-workspace-view={activeCollaboration ? workspaceView : undefined}
          style={
            workspaceWidth === undefined
              ? undefined
              : ({ '--collaboration-workspace-width': `${workspaceWidth}px` } as CSSProperties)
          }
          className={`agent-home-page${contextRailVisible ? ' agent-home-page-with-status' : ''}${
            experience ? ' agent-home-page-experience' : ''
          }${activeCollaboration ? ' collaboration-experience-active' : ' collaboration-experience-home'}${workspaceWide ? ' collaboration-workspace-wide' : ''}${
            workspaceExplicitOpen ? ' collaboration-workspace-explicit' : ''
          }${artifactsMainView ? ' is-artifacts-view' : ''}${
            mattersMainView || membersMainView || knowledgeMainView ? ' is-members-view' : ''
          }`}
          aria-label={
            experience?.purpose === 'automation'
              ? '自动化对话创建工作台'
              : experience?.purpose === 'conversion'
                ? '能力转化对话工作台'
                : '智能体工作台'
          }
        >
          {activeCollaboration ? (
            <CollaborationWorkspaceHeader
              title={activeCollaboration.title}
              avatarSeed={activeCollaboration.collaborationId}
              pendingApproval={
                approvalRequest
                  ? {
                      title: approvalRequest.title,
                      onOpen: () => {
                        closeOfficePreview?.();
                        setWorkspaceView('messages');
                        if (workspaceViewport.compact) closeWorkspace();
                        requestAnimationFrame(() =>
                          jumpToInteraction(approvalRequest.interactionId)
                        );
                      }
                    }
                  : undefined
              }
              collaboratorCount={visibleCollaborators.length}
              collaboratorsOpen={workspaceView === 'members'}
              citationsOpen={headerOverlay === 'citations'}
              workspace={workspaceView}
              usageOpen={headerOverlay === 'usage'}
              mattersCount={selectedMatterQuery.data?.matters.length ?? 0}
              artifactsCount={
                import.meta.env.DEV && new URLSearchParams(location.search).has('designData')
                  ? designArtifactCount
                  : (resourceCounts.data?.artifacts ??
                    collaborationWorkspaceReferences(sideItems.references).artifacts.length)
              }
              citationsCount={
                resourceCounts.data?.materials ??
                collaborationWorkspaceReferences(sideItems.references).sources.length
              }
              memoriesCount={sideItems.memories.length}
              overviewOpen={overviewVisible}
              onToggleOverview={() => {
                if (overviewVisible) closeWorkspace();
                else backToOverview();
              }}
              onShare={() => toggleHeaderOverlay('share')}
              onRename={() => renameWorkspaceCollaboration(activeCollaboration)}
              onExport={() => exportCollaborationRecord()}
              searchItems={collaborationSearchItems}
              onToggleCollaborators={() =>
                workspaceView === 'members'
                  ? changeWorkspace('messages')
                  : changeWorkspace('members')
              }
              onToggleCitations={() => toggleHeaderOverlay('citations')}
              onWorkspaceChange={changeWorkspace}
              onToggleUsage={() => toggleHeaderOverlay('usage')}
              onSearchSelect={handleCollaborationSearchSelect}
              onCopy={() => openCopyCollaboration(activeCollaboration)}
              onOpenSettings={() => setCollaborationSettingsOpen(true)}
            />
          ) : null}

          {appFrame ? null : (
            <aside className="agent-home-history" aria-label="协作历史">
              <section className="agent-home-history-section" aria-labelledby="agent-home-recents">
                <div className="agent-home-history-heading">
                  <h2 id="agent-home-recents">最近协作</h2>
                  <div className="agent-home-history-heading-actions">
                    {collaborationHistoryGroupMenu}
                    <button
                      className="agent-home-history-heading-action"
                      type="button"
                      aria-label="发起协作"
                      onClick={startNewCollaboration}
                    >
                      <Plus size={16} strokeWidth={1.75} aria-hidden />
                    </button>
                  </div>
                </div>
                {renderCollaborationHistoryList()}
              </section>
            </aside>
          )}

          <section className="agent-home-main">
            <div
              className={`agent-home-main-inner ${
                activeCollaboration ? 'agent-home-main-inner-active' : 'agent-home-main-inner-empty'
              }${artifactsMainView ? ' agent-home-main-inner-artifacts' : ''}${
                mattersMainView || membersMainView || knowledgeMainView
                  ? ' agent-home-main-inner-members'
                  : ''
              }`}
            >
              {activeCollaboration && mattersMainView ? (
                <CollaborationMatterWorkspace
                  key={`${authUser?.tenantId}:${authUser?.id}:${activeCollaboration.collaborationId}`}
                  collaborationId={activeCollaboration.collaborationId}
                  currentUserId={getDesignSuiteState() ? 'design-human-0' : authUser?.id}
                  tenantId={authUser?.tenantId}
                  currentRun={currentRun}
                  detailSelection={{
                    matterId:
                      matterDetailSelection?.collaborationId === activeCollaboration.collaborationId
                        ? matterDetailSelection.matterId
                        : undefined,
                    onChange: (matterId) =>
                      setMatterDetailSelection(
                        matterId
                          ? { collaborationId: activeCollaboration.collaborationId, matterId }
                          : undefined
                      )
                  }}
                  selectedRunContext={
                    matterRunSelection?.collaborationId === activeCollaboration.collaborationId
                      ? matterRunSelection.context
                      : undefined
                  }
                  onRunContextChange={changeWorkingMatter}
                  onContinue={(entry, context) => {
                    if (entry.collaborationId === activeCollaborationId) {
                      changeWorkingMatter(context);
                      closeWorkspace();
                      requestAnimationFrame(() => composerInputRef.current?.focus());
                    } else {
                      saveWorkingMatterSelection(
                        context,
                        authUser?.id,
                        entry.collaborationId,
                        authUser?.tenantId
                      );
                      closeWorkspace();
                      navigate(
                        agentCollaborationPath(entry.collaborationId, new URLSearchParams()),
                        {
                          state: { focusCollaborationComposer: entry.collaborationId }
                        }
                      );
                    }
                  }}
                />
              ) : null}
              {activeCollaboration && membersMainView ? (
                <CollaborationMemberWorkspace
                  collaborationId={activeCollaboration.collaborationId}
                  members={collaborationCollaborators.data?.data}
                  membersLoading={collaborationCollaborators.isLoading}
                  agentsById={memberAgentsById}
                  users={usersQuery.data ?? []}
                  currentUserId={getDesignSuiteState() ? 'design-human-0' : authUser?.id}
                  currentUserName={authUser?.name}
                  canInvite={Boolean(activeCollaborationId)}
                  onInvite={() => openCollaboratorPicker('all')}
                  onInviteAgents={() => openCollaboratorPicker('agent')}
                  onRemoveMember={removeCollaborator}
                  removingMemberKey={removingCollaboratorId}
                  matters={selectedMatterQuery.data?.matters.map((item) => item.matter) ?? []}
                  references={sideItems.references}
                  onPreviewReference={openReference}
                />
              ) : null}
              {activeCollaboration && artifactsMainView ? (
                <CollaborationArtifactExplorer
                  persistent
                  onFixtureCountChange={setDesignArtifactCount}
                  items={collaborationWorkspaceReferences(sideItems.references).artifacts}
                  previewUrls={attachmentPreviewUrls}
                  collaborationId={activeCollaboration.collaborationId}
                  currentUserId={getDesignSuiteState() ? 'design-human-0' : authUser?.id}
                  currentMatterId={
                    matterRunSelection?.collaborationId === activeCollaboration.collaborationId
                      ? matterRunSelection.context?.matterId
                      : undefined
                  }
                  matters={selectedMatterQuery.data?.matters ?? []}
                  collaborators={visibleCollaborators}
                  onPreview={openReference}
                  onOpenMatter={openMatter}
                  onCompose={() => changeWorkspace('messages')}
                />
              ) : null}
              {activeCollaboration && materialsMainView ? (
                getDesignSuiteState() ? (
                  <CollaborationMaterialWorkspace
                    items={
                      (import.meta.env.DEV ? getDesignSuiteState()?.materials : undefined) ??
                      collaborationWorkspaceReferences(sideItems.references).sources
                    }
                    onOpen={openReference}
                    onCompose={() => changeWorkspace('messages')}
                  />
                ) : (
                  <CollaborationResourceWorkspace
                    key={activeCollaboration.collaborationId + ':material'}
                    kind="material"
                    collaborationId={activeCollaboration.collaborationId}
                    items={collaborationWorkspaceReferences(sideItems.references).sources}
                    collaborators={visibleCollaborators}
                    matters={selectedMatterQuery.data?.matters ?? []}
                    onPreview={openReference}
                    onCompose={() => changeWorkspace('messages')}
                  />
                )
              ) : null}
              {activeCollaboration && pluginsMainView ? (
                <CollaborationAbilityWorkspace
                  run={currentRun}
                  combination={getDesignSuiteState() ? designCombination : pluginCombination}
                  agents={selectedParticipants.map((agent) => ({
                    id: agent.id,
                    name: agent.name
                  }))}
                  onCombinationChange={
                    getDesignSuiteState() ? setDesignCombination : setPluginCombination
                  }
                  onPluginCountChange={setRuntimePluginCount}
                />
              ) : null}
              {activeCollaboration && memoryMainView ? (
                <CollaborationMemoryWorkspace
                  collaborationId={activeCollaboration.collaborationId}
                  currentUserId={getDesignSuiteState() ? 'design-human-0' : authUser?.id}
                  traces={sideItems.memories}
                />
              ) : null}
              {activeCollaboration ? (
                <div
                  className="agent-home-continuous-workspace"
                  hidden={
                    mattersMainView || artifactsMainView || membersMainView || knowledgeMainView
                  }
                >
                  <div className="agent-home-run-shell">
                    <div
                      ref={taskContentRef}
                      className="agent-home-task-content"
                      role="log"
                      aria-label="协作消息"
                      onScroll={handleCollaborationContentScroll}
                    >
                      <div
                        ref={transcriptScroll.contentRef}
                        className="collaboration-transcript-content"
                      >
                        {collaborationState?.hasMoreRuns ? (
                          <div className="collaboration-history-loader">
                            <button
                              type="button"
                              className="agent-home-history-more"
                              disabled={agentCollaborationQuery.isLoadingEarlierRuns}
                              onClick={() => {
                                transcriptScroll.pauseFollowing();
                                agentCollaborationQuery.loadEarlierRuns();
                              }}
                            >
                              {agentCollaborationQuery.isLoadingEarlierRuns
                                ? '正在加载更早的消息…'
                                : agentCollaborationQuery.earlierRunsError
                                  ? '重新加载更早的消息'
                                  : '查看更早的消息'}
                            </button>
                            {agentCollaborationQuery.earlierRunsError ? (
                              <span role="status">暂时未能加载，当前消息已保留。</span>
                            ) : null}
                          </div>
                        ) : null}
                        {priorHumanHelpGroups.length > 0 ? (
                          <div
                            className="agent-home-prior-turns"
                            role="group"
                            aria-label={`之前 ${priorHumanHelpGroups.reduce((count, group) => count + group.length, 0)} 轮协作消息`}
                          >
                            {priorHumanHelpGroups.map((turns) => (
                              <CollaborationTurnThread
                                key={turns[0]!.runId}
                                turns={turns}
                                selectedReferenceIds={messageReferences.map((item) => item.id)}
                                previewUrls={attachmentPreviewUrls}
                                onOpenAttachment={openAttachment}
                                onCopy={copyCollaborationMessage}
                                onEdit={editCollaborationMessage}
                                onToggleReference={toggleMessageReference}
                              />
                            ))}
                          </div>
                        ) : null}
                        {liveHumanHelpGroup ? (
                          <CollaborationTurnThread
                            key={liveHumanHelpGroup[0]!.runId}
                            turns={liveHumanHelpGroup}
                            liveRun={currentRun}
                            pendingReply={
                              absorbPendingHumanHelp ? activeCollaboration.prompt : undefined
                            }
                            selectedReferenceIds={messageReferences.map((item) => item.id)}
                            previewUrls={attachmentPreviewUrls}
                            onOpenAttachment={openAttachment}
                            onCopy={copyCollaborationMessage}
                            onEdit={editCollaborationMessage}
                            onToggleReference={toggleMessageReference}
                            onOpenPlugins={() => changeWorkspace('plugins')}
                            onStopWaiting={requestStopWaiting}
                            stoppingWait={cancelRun.isPending}
                            onHumanHelpSubmit={(answer) => void submitRun(answer)}
                            onSuggestionSelect={prefillSuggestion}
                            renderInteraction={renderLiveInteraction}
                            streaming={realtimeStreaming}
                            collaborationId={activeCollaboration.id}
                            currentUserMessageId={
                              activeCollaboration.activeRunId ?? activeCollaboration.id
                            }
                            currentPrompt={activeCollaboration.prompt}
                            currentAttachments={
                              activeCollaboration.attachments ?? currentRun?.attachments ?? []
                            }
                          />
                        ) : activeCollaboration.status === 'idle' ? (
                          <p className="collaboration-empty-conversation" role="status">
                            这段协作还没有消息，可以从下方开始讨论。
                          </p>
                        ) : (
                          <>
                            <CollaborationMessageFrame
                              role="user"
                              author="你"
                              ariaLabel="用户消息"
                              messageId={activeCollaboration.activeRunId ?? activeCollaboration.id}
                            >
                              <CollaborationUserMessageBody
                                content={activeCollaboration.prompt}
                                attachments={
                                  activeCollaboration.attachments ?? currentRun?.attachments ?? []
                                }
                                previewUrls={attachmentPreviewUrls}
                                onOpenAttachment={openAttachment}
                              />
                              <CollaborationMessageActions
                                role="user"
                                selected={messageReferences.some(
                                  (item) => item.id === `${activeCollaboration.id}:user`
                                )}
                                onCopy={() =>
                                  void copyCollaborationMessage(activeCollaboration.prompt)
                                }
                                onEdit={() => editCollaborationMessage(activeCollaboration.prompt)}
                                onToggleReference={() =>
                                  toggleMessageReference({
                                    id: `${activeCollaboration.id}:user`,
                                    role: 'user',
                                    author: '你',
                                    content: activeCollaboration.prompt
                                  })
                                }
                              />
                            </CollaborationMessageFrame>
                            <CollaborationRunMessages
                              key={activeCollaboration.activeRunId ?? activeCollaboration.id}
                              run={currentRun}
                              renderUserInputAttachments={(files) => (
                                <CollaborationAttachmentCards
                                  attachments={files}
                                  previewUrls={attachmentPreviewUrls}
                                  onOpen={openAttachment}
                                />
                              )}
                              renderMatterTags={renderMessageMatterTags}
                              onOpenPlugins={() => changeWorkspace('plugins')}
                              onStopWaiting={requestStopWaiting}
                              stoppingWait={cancelRun.isPending}
                              statusContent={
                                !currentRun && activeCollaboration.status === 'unconfirmed' ? (
                                  <p role="status">发送结果尚未确认，请核对协作记录或重试。</p>
                                ) : !currentRun && running ? (
                                  <p className="collaboration-author-running" role="status">
                                    正在准备回复…
                                  </p>
                                ) : undefined
                              }
                              contextLabel={
                                meetingMessagePresentation(activeCollaboration.prompt)
                                  ?.responseLabel
                              }
                              selectedReferenceIds={messageReferences.map((item) => item.id)}
                              onCopy={copyCollaborationMessage}
                              onToggleReference={toggleMessageReference}
                              onHumanHelpSubmit={(answer) => void submitRun(answer)}
                              onSuggestionSelect={prefillSuggestion}
                              renderInteraction={renderLiveInteraction}
                              streaming={realtimeStreaming}
                            />
                          </>
                        )}
                        {currentRun &&
                        (runAllowsAction(currentRun, 'retry') ||
                          runAllowsAction(currentRun, 'resume')) ? (
                          <div
                            className="collaboration-run-recovery-actions"
                            role="group"
                            aria-label="运行恢复操作"
                          >
                            {runAllowsAction(currentRun, 'retry') ? (
                              <Button
                                size="small"
                                loading={retryRun.isPending}
                                disabled={!canRetry}
                                onClick={() => void requestRetry()}
                              >
                                重试本轮
                              </Button>
                            ) : null}
                            {runAllowsAction(currentRun, 'resume') ? (
                              <Button
                                size="small"
                                loading={resumeRun.isPending}
                                disabled={!canResume}
                                onClick={() => void requestResume()}
                              >
                                恢复执行
                              </Button>
                            ) : null}
                          </div>
                        ) : null}
                        {composerCommandTurns
                          .filter(
                            (turn) => turn.collaborationId === activeCollaboration.collaborationId
                          )
                          .map((turn) => (
                            <div className="collaboration-command-turn" key={turn.id}>
                              <CollaborationMessageFrame
                                role="user"
                                author="你"
                                ariaLabel="用户消息"
                                messageId={turn.id}
                              >
                                <CollaborationUserMessageBody
                                  content={turn.content}
                                  attachmentCount={0}
                                />
                                <CollaborationMessageActions
                                  role="user"
                                  selected={messageReferences.some((item) => item.id === turn.id)}
                                  onCopy={() => void copyCollaborationMessage(turn.content)}
                                  onEdit={() => editCollaborationMessage(turn.content)}
                                  onToggleReference={() =>
                                    toggleMessageReference({
                                      id: turn.id,
                                      role: 'user',
                                      author: '你',
                                      content: turn.content
                                    })
                                  }
                                />
                              </CollaborationMessageFrame>
                              <section
                                className="agent-home-run-message agent-home-assistant-message collaboration-run-stream"
                                aria-label="协作回复"
                              >
                                <div>
                                  <ComposerCommandProcess turn={turn} />
                                </div>
                              </section>
                            </div>
                          ))}
                      </div>
                    </div>
                  </div>
                </div>
              ) : (
                <section
                  className="agent-home-empty"
                  aria-label={experience ? '通过对话创建自动化' : '发起协作'}
                >
                  <header className="agent-home-greeting">
                    {experience ? (
                      <span className="agent-home-experience-label">{experience.label}</span>
                    ) : null}
                    <h1>{greeting}</h1>
                    <p>
                      {experience?.description ||
                        '我可以帮你分析问题、协调资源、执行任务，让复杂的工作更简单。'}
                    </p>
                    {!experience ? (
                      <div className="collaboration-home-brand" aria-hidden>
                        <CollaborationSignature />
                        <CollaborationHomeCompanion />
                      </div>
                    ) : null}
                  </header>
                  {!experience ? (
                    <div className="collaboration-home-scenarios-heading">
                      <h2>从具体任务开始</h2>
                      <span>点击场景，快速开始协作</span>
                    </div>
                  ) : null}
                  <div
                    className="agent-home-quick-grid"
                    role="group"
                    aria-label={experience ? '自动化对话建议' : '协作场景'}
                  >
                    {displayedQuickActions.map((action) => {
                      const Icon = action.icon;
                      return (
                        <button
                          key={action.id}
                          className={`agent-home-quick-card agent-home-quick-card-${action.tone}`}
                          type="button"
                          onClick={() =>
                            'mechanismPackage' in action
                              ? applyScenarioShortcut(action)
                              : applyQuickAction(action.prompt)
                          }
                        >
                          <span className="agent-home-quick-card-icon">
                            <Icon size={18} aria-hidden />
                          </span>
                          <span>
                            <b>{action.title}</b>
                            <small>{action.description}</small>
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </section>
              )}

              {
                <>
                  {automationSuggestion ? (
                    <CollaborationAutomationSuggestionBar
                      collaborationTitle={automationSuggestion.collaborationTitle}
                      candidates={automationSuggestion.candidates}
                      selectedIndex={automationSuggestionIndex}
                      confirmPending={false}
                      confirmDisabled={!signedIn}
                      onSelect={setAutomationSuggestionIndex}
                      onConfirm={() => void confirmSuggestedAutomation()}
                      onDismiss={() => setAutomationSuggestion(undefined)}
                    />
                  ) : null}
                  {automationDraft &&
                  automationDraft.tenantId === authUser?.tenantId &&
                  automationDraft.userId === authUser?.id &&
                  automationDraft.collaborationId === automationCollaborationId ? (
                    <CollaborationAutomationCreateModal
                      key={`${automationDraft.tenantId}:${automationDraft.userId}:${automationDraft.idempotencyKey}`}
                      {...automationDraft}
                      onClose={() => setAutomationDraft(undefined)}
                      onCreated={() => setAutomationSuggestion(undefined)}
                    />
                  ) : null}
                  {activeCollaboration && transcriptScroll.hasNewProgress ? (
                    <button
                      type="button"
                      className="collaboration-new-progress"
                      onClick={transcriptScroll.jumpToLatest}
                    >
                      有新进展，回到最新 ↓
                    </button>
                  ) : null}
                  {activeCollaboration && agentCollaborationQuery.isLoading ? (
                    <CollaborationHistoryLoadingBar />
                  ) : null}
                  {activeCollaboration &&
                  agentCollaborationQuery.error &&
                  !agentCollaborationQuery.data ? (
                    <div className="agent-home-read-error" role="alert">
                      <span>协作记录没有读完整，可以重新读取。已显示的消息和当前输入还在。</span>
                      <Button
                        size="small"
                        type="text"
                        loading={agentCollaborationQuery.isFetching}
                        onClick={() => {
                          void agentCollaborationQuery.refetch();
                          if (runQuery.error) void runQuery.refetch();
                        }}
                      >
                        重新读取协作
                      </Button>
                    </div>
                  ) : null}
                  <AgentInputComposer
                    actionLayout={experience ? 'full' : 'single'}
                    inputRef={composerInputRef}
                    value={inputValue}
                    onValueChange={setInputValue}
                    onSubmit={() => void submitRun()}
                    commands={composerCommands}
                    features={{
                      files: true
                    }}
                    placeholder={
                      approvalRequest
                        ? '请在上方确认本次操作…'
                        : visibleInputRequest
                          ? '可直接在这里补充信息，或填写上方表单…'
                          : officeEditReferences.length
                            ? officeEditAnnotationCount
                              ? `可补充整体要求，或直接按 ${officeEditReferences.length} 个引用、${officeEditAnnotationCount} 条批注修改…`
                              : `描述希望 AI 如何修改这 ${officeEditReferences.length} 个引用…`
                            : activeCollaboration
                              ? busy
                                ? '随时补充想法或添加资料…'
                                : '继续补充要求，或输入新的请求…'
                              : directAgent
                                ? `告诉 ${directAgent.name} 需要完成什么…`
                                : experience?.composerPlaceholder
                    }
                    connection={
                      signedIn
                        ? {
                            status: collaborationChannelStatus,
                            label: collaborationChannelStatusLabel(collaborationChannelStatus)
                          }
                        : undefined
                    }
                    headerActionsAlign="start"
                    headerActions={
                      !activeCollaboration?.collaborationId &&
                      !routeCid &&
                      !matterRunSelection &&
                      !experience ? (
                        <div className="entry-toolbar">
                          <EntryModeControl
                            value={entryMode}
                            onChange={(mode) => {
                              setEntryMode(mode);
                              if (mode === 'explicit') {
                                if (signedIn) setEntryContextOpen(true);
                                else requestLogin('missing');
                              }
                            }}
                            disabled={busy}
                          />
                          {entryMode === 'explicit' ? (
                            <EntryContextControl
                              value={entryContext}
                              onChange={setEntryContext}
                              knowledgeIds={knowledgeBaseIds}
                              onKnowledgeChange={setKnowledgeBaseIds}
                              open={entryContextOpen}
                              onOpenChange={setEntryContextOpen}
                              disabled={!signedIn || busy}
                            />
                          ) : null}
                          {entryResolving ? (
                            <span className="entry-context-help">正在识别需求与关联事项…</span>
                          ) : null}
                        </div>
                      ) : undefined
                    }
                    leadingChrome={
                      <div className="agent-home-collaboration-chrome">
                        {!activeCollaboration && !experience ? (
                          <HomeScenarioShortcuts
                            scenarios={collaborationScenarios}
                            onSelect={applyScenarioShortcut}
                            disabled={busy}
                          />
                        ) : null}
                        {activeCollaboration ? <OfficeConversationReview /> : null}
                        <KnowledgeSourcePicker
                          open={knowledgePickerOpen}
                          onOpenChange={setKnowledgePickerOpen}
                          value={knowledgeBaseIds}
                          onChange={setKnowledgeBaseIds}
                          disabled={!signedIn || busy}
                        />
                      </div>
                    }
                    extensionActions={[
                      {
                        id: 'knowledge',
                        label: '知识库',
                        description: '指定知识来源，未选择时由 AI 按需检索',
                        icon: BookOpen,
                        disabled: !signedIn || busy,
                        onSelect: () => setKnowledgePickerOpen(true)
                      }
                    ]}
                    pluginControl={{
                      count: pluginControlCount,
                      accessibleLabel:
                        capabilityMode === 'auto' ? '按需调用能力，调整能力选择' : undefined,
                      label: capabilityMode === 'auto' ? '按需调用' : '插件',
                      detail: activeCollaboration
                        ? '查看本次协作及各智能体的插件'
                        : capabilityMode === 'auto'
                          ? '自动调用可用能力，也可调整手动选择'
                          : '选择本次协作使用的插件',
                      onOpen: () => setPluginComposerOpen(true)
                    }}
                    usageMeter={
                      activeCollaboration ? (
                        <CollaborationUsageRing
                          run={currentRun}
                          runUsage={runUsage}
                          collaborationUsage={collaborationUsage.data}
                          collaborationUsageLoading={collaborationUsage.isLoading}
                          collaborationUsageError={Boolean(collaborationUsage.error)}
                          contextLength={
                            (models.data ?? []).find(
                              (model) => (model.modelCatalogId || model.modelId) === composerModelId
                            )?.contextLength ?? 0
                          }
                        />
                      ) : undefined
                    }
                    interactionContent={
                      meetingSnapshot.phase !== 'idle' || meetingPendingDeliveries > 0 ? (
                        <MeetingRecorderPanel
                          snapshot={meetingSnapshot}
                          elapsedMs={
                            meetingSnapshot.startedAt ? meetingNow - meetingSnapshot.startedAt : 0
                          }
                          pendingDeliveries={meetingPendingDeliveries}
                          deliveryBlocked={meetingDeliveryBlocked}
                          onRetry={retryMeetingDelivery}
                          onFinish={() => void finishMeetingMode()}
                        />
                      ) : undefined
                    }
                    meetingPreparation={
                      meetingReady ? { onDismiss: () => setMeetingReady(false) } : undefined
                    }
                    agents={composerAgents}
                    agentsLoading={agentsQuery.isLoading}
                    selectedParticipants={selectedParticipants}
                    onSelectedParticipantsChange={setSelectedParticipants}
                    attachments={attachments}
                    onFilesSelected={handleAttachments}
                    onAttachmentPreview={openAttachment}
                    onAttachmentRemove={removeAttachment}
                    messageReferences={messageReferences}
                    onMessageReferenceRemove={toggleMessageReference}
                    contentReferences={officeContentReferences}
                    onContentReferenceSelect={(reference) => {
                      const draft = officeEditReferences.find((item) => item.id === reference.id);
                      if (draft) focusOfficeSelection?.(draft.selection);
                    }}
                    onContentReferenceRemove={(reference) =>
                      setOfficeEditReferences((current) =>
                        current.filter((item) => item.id !== reference.id)
                      )
                    }
                    onContentReferenceItemChange={(reference, annotationId, text) =>
                      setOfficeEditReferences((current) =>
                        current.map((draft) =>
                          draft.id === reference.id
                            ? {
                                ...draft,
                                annotations: draft.annotations.map((item) =>
                                  item.id === annotationId ? { ...item, text } : item
                                )
                              }
                            : draft
                        )
                      )
                    }
                    onContentReferenceItemCommit={(reference, annotationId, rawText) => {
                      const text = rawText.trim();
                      if (!text) return;
                      setOfficeEditReferences((current) =>
                        current.map((draft) =>
                          draft.id === reference.id
                            ? {
                                ...draft,
                                annotations: draft.annotations.map((item) =>
                                  item.id === annotationId ? { ...item, text } : item
                                )
                              }
                            : draft
                        )
                      );
                      updateOfficeModificationAnnotation?.(annotationId, text);
                    }}
                    onContentReferenceItemRemove={(reference, annotationId) =>
                      setOfficeEditReferences((current) =>
                        current.map((draft) =>
                          draft.id === reference.id
                            ? {
                                ...draft,
                                annotations: draft.annotations.filter(
                                  (item) => item.id !== annotationId
                                )
                              }
                            : draft
                        )
                      )
                    }
                    onMeetingMode={openMeetingMode}
                    runtimeModes={{
                      catalog: runtimeModeCatalog.data,
                      selected:
                        draftRuntimeMode ?? (typedRuntimeMode ? resolvedRuntimeMode : undefined),
                      active:
                        currentRun?.presentation.lifecycle !== 'terminal'
                          ? currentRun?.runtimeMode
                          : undefined,
                      loading: runtimeModeCatalog.isLoading,
                      error: !signedIn
                        ? '登录后可选择执行机制'
                        : runtimeModeCatalog.error
                          ? '执行机制加载失败，请刷新重试'
                          : draftRuntimeMode && !resolvedRuntimeMode
                            ? '所选版本已更新或不可用，请重新选择'
                            : undefined,
                      onSelect: setDraftRuntimeMode,
                      onReset: () => {
                        setDraftRuntimeMode(undefined);
                        setInputValue(removeComposerModeTags);
                        window.setTimeout(() => composerInputRef.current?.focus(), 0);
                      },
                      onReload: () => {
                        void runtimeModeCatalog.refetch();
                      }
                    }}
                    permission={permission}
                    onPermissionChange={setPermission}
                    onOpenPermissionDocs={() => window.location.assign('/docs/')}
                    models={models.data ?? []}
                    modelProviders={models.providers}
                    modelProvidersError={models.providersError}
                    onModelProvidersReload={models.reloadProviders}
                    onModelProviderSelect={models.loadProviderModels}
                    modelsLoading={models.isLoading}
                    modelsError={models.error ? '模型列表加载失败，请重试。' : undefined}
                    onModelsReload={() => void models.refetch()}
                    modelId={composerModelId}
                    onModelChange={(value) => {
                      composerPreferenceRestoreState().edited.add('model');
                      composerPreferenceRestoreState().edited.add('parameters');
                      setModelId(value);
                      setModelParameters({});
                    }}
                    thinking={thinking}
                    onThinkingChange={(value) => {
                      composerPreferenceRestoreState().edited.add('thinking');
                      setThinking(value);
                    }}
                    speed={speed}
                    onSpeedChange={(value) => {
                      composerPreferenceRestoreState().edited.add('speed');
                      setSpeed(value);
                    }}
                    modelParameters={effectiveModelParameters}
                    onModelParameterChange={(id, value) => {
                      composerPreferenceRestoreState().edited.add('parameters');
                      setModelParameters((current) => ({ ...current, [id]: value }));
                    }}
                    execution={{
                      busy: busy && !composerInputRequest,
                      pause: {
                        visible: runAllowsAction(currentRun, 'pause'),
                        pending: pauseRun.isPending,
                        disabled: !canPause,
                        onAction: () => void requestPause()
                      },
                      continue: {
                        visible: runAllowsAction(currentRun, 'continue'),
                        pending: continueRun.isPending,
                        disabled: !canContinue,
                        onAction: () => void requestContinue()
                      },
                      stop: {
                        pending: cancelRequested || cancelRun.isPending,
                        disabled: !canCancel || pauseControlPending,
                        onAction: () => void requestCancel()
                      }
                    }}
                    submitLabel="发送消息"
                    inputDisabled={entryResolving || Boolean(entryAdmission)}
                    submitPending={startRun.isPending || entryResolving || Boolean(entryAdmission)}
                    submitDisabled={attachments.some(
                      (item) => item.state !== 'ready' || !item.attachment
                    )}
                  />
                </>
              }
              {!activeCollaboration && !experience && signedIn ? (
                <CollaborationHomeContinuation
                  items={collaborations.filter((item) => item.purpose === 'general')}
                  onOpen={(id) => {
                    const item = collaborations.find((entry) => entry.id === id);
                    if (item) openWorkspaceCollaboration(item);
                  }}
                  loading={collaborationHistory.isLoading}
                  failed={Boolean(collaborationHistory.error)}
                  onRetry={() => void collaborationHistory.refetch()}
                />
              ) : null}
              {pluginComposerOpen ? (
                currentRun && currentRun.presentation.lifecycle !== 'terminal' ? (
                  <CollaborationPluginModal
                    open
                    run={currentRun}
                    onPluginCountChange={setRuntimePluginCount}
                    onClose={() => setPluginComposerOpen(false)}
                  />
                ) : (
                  <PluginCombinationModal
                    open
                    capabilityMode={capabilityMode}
                    onCapabilityModeChange={setCapabilityMode}
                    combination={pluginCombination}
                    agents={selectedParticipants.map((agent) => ({
                      id: agent.id,
                      name: agent.name
                    }))}
                    onChange={setPluginCombination}
                    onClose={() => setPluginComposerOpen(false)}
                  />
                )
              ) : null}
            </div>
            {activeCollaboration &&
            workspaceView === 'messages' &&
            userMessageLocatorItems.length > 1 ? (
              <CollaborationMessageLocator
                items={userMessageLocatorItems}
                activeId={activeUserMessageId}
                onSelect={scrollToUserMessage}
              />
            ) : null}
          </section>

          {activeCollaboration && contextRailVisible ? (
            <CollaborationWorkspaceRail
              key={activeCollaboration.collaborationId}
              title={
                previewTarget?.title ||
                (workspaceView === 'matters'
                  ? '事项'
                  : workspaceView === 'plugins'
                    ? '能力'
                    : workspaceView === 'memory'
                      ? '记忆'
                      : workspaceView === 'materials'
                        ? '资料'
                        : headerOverlay === 'citations'
                          ? '资料'
                          : headerOverlay === 'usage'
                            ? '用量与成本'
                            : headerOverlay === 'share'
                              ? '分享协作'
                              : '运行记录')
              }
              view={
                previewTarget?.id ||
                (workspaceView !== 'messages' ? workspaceView : headerOverlay || 'overview')
              }
              wide={workspaceWide}
              onResize={setWorkspaceWidth}
              onBack={backToOverview}
              onClose={closeWorkspace}
              onToggleWide={() => {
                setWorkspaceWidth(undefined);
                setWorkspaceWide((value) => !value);
              }}
            >
              {headerOverlay === 'overview' ? (
                <CollaborationOverview
                  matters={selectedMatterQuery.data?.matters.map((item) => item.matter)}
                  mattersLoading={selectedMatterQuery.isLoading}
                  mattersError={Boolean(selectedMatterQuery.error)}
                  collaborators={visibleCollaborators}
                  run={overviewRun}
                  runScopeLabel={overviewRun?.runId === currentRun?.runId ? '当前任务' : '回看任务'}
                  references={overviewReferences}
                  focusItems={[
                    ...(approvalRequest
                      ? [
                          {
                            id: approvalRequest.interactionId,
                            kind: 'approval',
                            title: approvalRequest.title,
                            onSelect: () => {
                              closeWorkspace();
                              requestAnimationFrame(() =>
                                jumpToInteraction(approvalRequest.interactionId)
                              );
                            }
                          }
                        ]
                      : []),
                    ...inputRequests.map((request) => ({
                      id: request.interactionId,
                      kind: 'input',
                      title: collaborationInputQuestionTitle(request.prompt),
                      onSelect: () => {
                        closeWorkspace();
                        requestAnimationFrame(() => jumpToInteraction(request.interactionId));
                      }
                    }))
                  ]}
                  onCollaborators={() => changeWorkspace('members')}
                  onInvite={openCollaboratorPicker}
                  canInvite={Boolean(activeCollaborationId)}
                  onMatters={() => changeWorkspace('matters')}
                  onOpenMatter={openMatter}
                  onArtifacts={() => changeWorkspace('artifacts')}
                  onSources={() => toggleHeaderOverlay('citations')}
                  onPreview={openReference}
                />
              ) : headerOverlay === 'share' ? (
                <section className="collaboration-share-panel" aria-label="分享协作">
                  <h3>{activeCollaboration.title}</h3>
                  <p>协作链接仅对已有权限的成员开放。需要一起参与时，请添加协作者。</p>
                  <Button
                    onClick={() => {
                      const url = new URL(
                        agentCollaborationPath(
                          activeCollaboration.collaborationId,
                          new URLSearchParams()
                        ),
                        window.location.origin
                      );
                      const tenant = searchParams.get('tid');
                      if (tenant) url.searchParams.set('tid', tenant);
                      void copyCollaborationMessage(url.toString());
                    }}
                  >
                    复制协作链接
                  </Button>
                  <Button onClick={() => openCollaboratorPicker('all')}>添加协作者</Button>
                  <Button onClick={() => openCopyCollaboration(activeCollaboration)}>
                    复制为新的协作
                  </Button>
                </section>
              ) : headerOverlay === 'reference' && previewTarget ? (
                <section className="collaboration-reference-details" aria-label="资料详情">
                  <p>{previewTarget.detail}</p>
                  {previewTarget.attachment ? (
                    <MessageFileCard
                      key={previewTarget.attachment.id}
                      attachmentId={previewTarget.attachment.id}
                      fallbackName={previewTarget.attachment.name}
                    />
                  ) : null}
                  <Button
                    onClick={() => {
                      const ref = previewTarget;
                      setMessageReferences((current) =>
                        current.some((item) => item.id === ref.id)
                          ? current
                          : [
                              ...current,
                              {
                                id: ref.id,
                                role: 'assistant',
                                author: '资料引用',
                                content:
                                  ref.title +
                                  (referencePreviewContent ? `\n${referencePreviewContent}` : '')
                              }
                            ]
                      );
                      closeWorkspace();
                      requestAnimationFrame(() => composerInputRef.current?.focus());
                    }}
                  >
                    引用到讨论
                  </Button>
                  {attachmentPreviewQuery.isLoading && previewTarget.attachment ? (
                    <p role="status">正在读取资料…</p>
                  ) : attachmentPreviewQuery.error && previewTarget.attachment ? (
                    <p role="alert">
                      资料读取失败，请重试。
                      <Button onClick={() => void attachmentPreviewQuery.refetch()}>重试</Button>
                    </p>
                  ) : previewHasNoExtractedText ? (
                    <p>原件已保留，暂无可用正文预览。</p>
                  ) : referencePreviewIsFilePlaceholder ? (
                    <p>此文件可下载后打开。</p>
                  ) : (
                    <AgentMessageContent
                      content={referencePreviewContent || '此资料没有文本预览。'}
                    />
                  )}
                </section>
              ) : headerRailOpen && activeCollaboration ? (
                <CollaborationHeaderRail
                  icon={headerOverlay === 'citations' ? Quote : Gauge}
                  title={headerOverlay === 'citations' ? '资料' : '用量与成本'}
                  count={
                    headerOverlay === 'citations'
                      ? collaborationWorkspaceReferences(sideItems.references).sources.length
                      : collaborationUsage.data
                        ? formatTokenCount(collaborationUsage.data.tokens)
                        : 0
                  }
                  onClose={() => setHeaderOverlay(null)}
                >
                  {headerOverlay === 'citations' ? (
                    <CollaborationCitationProcess
                      onPreview={openReference}
                      items={sideItems.references}
                      runs={[
                        ...priorRuns,
                        ...(currentRun
                          ? [{ ...currentRun, message: activeCollaboration.prompt }]
                          : [])
                      ]}
                    />
                  ) : (
                    <CollaborationUsageRing
                      layout="page"
                      meter="collaboration"
                      run={currentRun}
                      runUsage={runUsage}
                      collaborationUsage={collaborationUsage.data}
                      collaborationUsageLoading={collaborationUsage.isLoading}
                      collaborationUsageError={Boolean(collaborationUsage.error)}
                      contextLength={
                        (models.data ?? []).find(
                          (model) => (model.modelCatalogId || model.modelId) === composerModelId
                        )?.contextLength ?? 0
                      }
                    />
                  )}
                </CollaborationHeaderRail>
              ) : null}
            </CollaborationWorkspaceRail>
          ) : null}
          <CollaborationCopyModal
            open={Boolean(copyTarget)}
            source={
              copyTarget
                ? {
                    collaborationId: copyTarget.collaborationId,
                    title: copyTarget.title,
                    purpose: copyTarget.purpose,
                    latestRunId: copyTarget.activeRunId
                  }
                : null
            }
            currentUserId={getDesignSuiteState() ? 'design-human-0' : authUser?.id}
            currentUserName={authUser?.name}
            onCancel={() => setCopyTarget(null)}
            onCopied={applyCopiedCollaboration}
          />
          <Modal
            className="agent-home-collaboration-settings"
            open={collaborationSettingsOpen}
            title="协作设置"
            footer={null}
            destroyOnHidden
            onCancel={() => setCollaborationSettingsOpen(false)}
          >
            <p>这些选项只作用于当前协作，不会改全局或其它协作。</p>
            <div
              className="agent-home-collaboration-settings-group"
              role="radiogroup"
              aria-label="本协作执行权限"
            >
              <strong>执行权限</strong>
              {(
                [
                  ['always_ask', '需要时先征求你同意'],
                  ['on_demand', '常规操作自行处理，关键步骤再问你'],
                  ['full_access', '本协作内尽量自动完成，降低确认']
                ] as const
              ).map(([mode, detail]) => (
                <button
                  key={mode}
                  type="button"
                  role="radio"
                  aria-checked={permission === mode}
                  className={permission === mode ? 'is-active' : undefined}
                  onClick={() => setPermission(mode)}
                >
                  <b>{collaborationPermissionLabels[mode]}</b>
                  <small>{detail}</small>
                </button>
              ))}
            </div>
          </Modal>
          <Modal
            className="agent-home-collaborator-modal"
            open={collaboratorPickerOpen}
            width={collaboratorModalWidth}
            title={null}
            footer={null}
            destroyOnHidden
            onCancel={() => setCollaboratorPickerOpen(false)}
          >
            <header className="agent-home-collaborator-modal-header">
              <span className="agent-home-collaborator-modal-mark" aria-hidden>
                <UsersRound size={22} />
              </span>
              <span>
                <strong>{collaboratorPickerKind === 'agent' ? '添加智能体' : '添加协作者'}</strong>
                <small>
                  {collaboratorPickerKind === 'agent'
                    ? '选择可随时参与本协作的智能体能力'
                    : '从成员和智能体中选择，共同参与本次协作'}
                </small>
              </span>
            </header>
            <div className="agent-home-collaborator-transfer">
              <section className="agent-home-collaborator-pane" aria-label="可选协作者">
                <div className="agent-home-collaborator-pane-head">
                  <span>
                    <strong>可选协作者</strong>
                    <small>{visibleCandidateOptions.length} 位可选</small>
                  </span>
                  {candidateSelection.length ? <em>已选 {candidateSelection.length}</em> : null}
                </div>
                <Input
                  autoFocus
                  allowClear
                  prefix={<Search size={16} aria-hidden />}
                  placeholder="搜索姓名、邮箱或智能体名称"
                  value={collaboratorSearch}
                  onChange={(event) => setCollaboratorSearch(event.target.value)}
                />
                <div
                  className="agent-home-collaborator-list"
                  role="listbox"
                  aria-label="可添加的协作者"
                  aria-multiselectable="true"
                >
                  {usersQuery.isLoading || agentsQuery.isLoading ? (
                    <div className="agent-home-collaborator-state">
                      <LoaderCircle className="agent-home-spin" size={20} />
                      正在加载协作者…
                    </div>
                  ) : visibleCandidateOptions.length ? (
                    visibleCandidateOptions.map((option) => {
                      const selected = candidateSelection.includes(option.key);
                      return (
                        <CollaboratorTransferOption
                          key={option.key}
                          option={option}
                          selected={selected}
                          onSelect={() =>
                            setCandidateSelection((current) =>
                              selected
                                ? current.filter((key) => key !== option.key)
                                : [...current, option.key]
                            )
                          }
                          onMove={() => {
                            setPendingCollaboratorKeys((current) => [
                              ...new Set([...current, option.key])
                            ]);
                            setCandidateSelection((current) =>
                              current.filter((key) => key !== option.key)
                            );
                          }}
                        />
                      );
                    })
                  ) : (
                    <div className="agent-home-collaborator-state">没有找到匹配的协作者</div>
                  )}
                </div>
              </section>

              <div className="agent-home-collaborator-transfer-actions" aria-label="移动协作者">
                <Button
                  type="primary"
                  aria-label="添加到协作"
                  disabled={!candidateSelection.length}
                  icon={<ChevronRight size={16} />}
                  onClick={moveSelectedCollaboratorsRight}
                />
                <Button
                  aria-label="移出待添加"
                  disabled={!pendingSelection.length}
                  icon={<ChevronLeft size={16} />}
                  onClick={moveSelectedCollaboratorsLeft}
                />
              </div>

              <section className="agent-home-collaborator-pane is-target" aria-label="本次协作成员">
                <div className="agent-home-collaborator-pane-head">
                  <span>
                    <strong>本次协作</strong>
                    <small>
                      {existingCollaboratorOptions.length} 位已有 ·{' '}
                      {pendingCollaboratorOptions.length} 位待添加
                    </small>
                  </span>
                  {pendingCollaboratorOptions.length ? (
                    <em>新增 {pendingCollaboratorOptions.length}</em>
                  ) : null}
                </div>
                <div className="agent-home-collaborator-target-hint">
                  <UsersRound size={14} />
                  协作者将共享本次任务上下文
                </div>
                <div
                  className="agent-home-collaborator-list"
                  role="listbox"
                  aria-label="已选择的协作者"
                  aria-multiselectable="true"
                >
                  {existingCollaboratorOptions.map((option) => (
                    <CollaboratorTransferOption key={option.key} option={option} existing />
                  ))}
                  {pendingCollaboratorOptions.map((option) => {
                    const selected = pendingSelection.includes(option.key);
                    return (
                      <CollaboratorTransferOption
                        key={option.key}
                        option={option}
                        selected={selected}
                        onSelect={() =>
                          setPendingSelection((current) =>
                            selected
                              ? current.filter((key) => key !== option.key)
                              : [...current, option.key]
                          )
                        }
                        onMove={() => {
                          setPendingCollaboratorKeys((current) =>
                            current.filter((key) => key !== option.key)
                          );
                          setPendingSelection((current) =>
                            current.filter((key) => key !== option.key)
                          );
                        }}
                      />
                    );
                  })}
                  {!existingCollaboratorOptions.length && !pendingCollaboratorOptions.length ? (
                    <div className="agent-home-collaborator-state">从左侧选择协作者</div>
                  ) : null}
                </div>
              </section>
            </div>
            <footer className="agent-home-collaborator-modal-footer">
              <span>
                {pendingCollaboratorOptions.length
                  ? `本次将新增 ${pendingCollaboratorOptions.length} 位协作者`
                  : '可同时添加人类成员和智能体'}
              </span>
              <div>
                <Button onClick={() => setCollaboratorPickerOpen(false)}>取消</Button>
                <Button
                  type="primary"
                  disabled={!pendingCollaboratorOptions.length}
                  loading={addingCollaborator}
                  onClick={() => void addSelectedCollaborators()}
                >
                  添加 {pendingCollaboratorOptions.length || ''} 位协作者
                </Button>
              </div>
            </footer>
          </Modal>
          <Modal
            open={Boolean(previewTarget) && !activeCollaboration}
            title={
              attachmentPreviewQuery.data?.name ??
              previewTarget?.title ??
              previewAttachment?.name ??
              '预览'
            }
            footer={null}
            width={attachmentPreviewModalWidth}
            destroyOnHidden
            onCancel={() => setPreviewTarget(undefined)}
          >
            <div className="agent-home-attachment-modal">
              <header>
                <span>
                  {attachmentPreviewQuery.data?.mediaType ??
                    previewTarget?.mediaType ??
                    previewAttachment?.mediaType ??
                    (previewTarget?.kind === 'citation' ? 'text/plain' : '')}
                </span>
                <span>
                  {previewTarget?.kind === 'citation'
                    ? '引用消息'
                    : formatAttachmentSize(
                        attachmentPreviewQuery.data?.sizeBytes ??
                          previewTarget?.sizeBytes ??
                          previewAttachment?.sizeBytes ??
                          0
                      )}
                </span>
              </header>
              {previewAttachment && attachmentPreviewQuery.isLoading ? (
                <p className="agent-home-attachment-loading" role="status">
                  <LoaderCircle className="agent-home-spin" size={16} aria-hidden />
                  正在读取解析内容…
                </p>
              ) : previewAttachment && attachmentPreviewQuery.error ? (
                <p className="agent-home-attachment-error" role="alert">
                  附件内容读取失败，请稍后重试
                </p>
              ) : (
                <>
                  {attachmentPreviewQuery.data?.truncated ? (
                    <p className="agent-home-attachment-notice">
                      内容较长，预览与模型上下文已按安全上限截断。
                    </p>
                  ) : null}
                  {previewAttachment &&
                  isImageComposerAttachment(
                    attachmentPreviewQuery.data?.name ?? previewAttachment.name,
                    attachmentPreviewQuery.data?.mediaType ?? previewAttachment.mediaType
                  ) &&
                  (attachmentPreviewUrls[previewAttachment.id] ||
                    attachments.find((item) => item.attachment?.id === previewAttachment.id)
                      ?.previewUrl) ? (
                    <img
                      className="agent-home-attachment-image"
                      src={
                        attachmentPreviewUrls[previewAttachment.id] ??
                        attachments.find((item) => item.attachment?.id === previewAttachment.id)
                          ?.previewUrl
                      }
                      alt={previewAttachment.name}
                    />
                  ) : previewHasNoExtractedText ? (
                    <p className="agent-home-attachment-notice">原件已保留，暂无可用正文预览。</p>
                  ) : (
                    <pre>
                      {previewAttachment
                        ? (attachmentPreviewQuery.data?.content ??
                          previewAttachment.preview ??
                          previewTarget?.content ??
                          '')
                        : (previewTarget?.content ?? '')}
                    </pre>
                  )}
                </>
              )}
            </div>
          </Modal>
        </main>
      </div>
    </WorkComponentHost>
  );
  return (
    <OfficeDocumentReferenceProvider documentsByAttachment={sideItems.documentLinks}>
      {workspaceContent}
    </OfficeDocumentReferenceProvider>
  );
}

function MeetingRecorderPanel({
  snapshot,
  elapsedMs,
  pendingDeliveries,
  deliveryBlocked,
  onRetry,
  onFinish
}: {
  snapshot: MeetingTranscriptionSnapshot;
  elapsedMs: number;
  pendingDeliveries: number;
  deliveryBlocked: boolean;
  onRetry: () => void;
  onFinish: () => void;
}) {
  return (
    <section className="agent-home-meeting-recorder" aria-label="会议录音与实时转写">
      <header>
        <span className="agent-home-meeting-recorder-mark" aria-hidden>
          <AudioLines size={18} />
        </span>
        <span>
          <strong>
            {snapshot.phase === 'idle'
              ? '会议转写待送达'
              : snapshot.phase === 'stopping'
                ? '正在结束会议'
                : '会议模式'}
          </strong>
          <small>
            {snapshot.phase === 'idle'
              ? '转写仍保存在当前页面的送达队列中'
              : '音频正通过安全 WebSocket 实时转写'}
          </small>
        </span>
        <time>{formatMeetingClock(elapsedMs)}</time>
      </header>
      <div className="agent-home-meeting-wave" aria-hidden>
        {Array.from({ length: 18 }, (_, index) => (
          <i key={index} style={{ animationDelay: `${(index % 6) * 90}ms` }} />
        ))}
      </div>
      <p className={snapshot.interimText ? 'has-interim' : undefined} aria-live="polite">
        {snapshot.interimText || '正在聆听，稳定转写会自动进入当前协作…'}
      </p>
      <footer>
        <span>已送达 {snapshot.charCount} 字</span>
        <span>稳定缓冲 {snapshot.bufferedChars} 字</span>
        <span>
          {deliveryBlocked
            ? `有 ${pendingDeliveries} 段需要手动送达`
            : pendingDeliveries
              ? `待确认 ${pendingDeliveries} 段`
              : '实时送达正常'}
        </span>
        {deliveryBlocked ? (
          <button type="button" onClick={onRetry}>
            重新送达
          </button>
        ) : snapshot.phase !== 'idle' ? (
          <button type="button" disabled={snapshot.phase === 'stopping'} onClick={onFinish}>
            {snapshot.phase === 'stopping' ? (
              <LoaderCircle className="agent-home-spin" size={15} aria-hidden />
            ) : null}
            {snapshot.phase === 'stopping' ? '结束中…' : '结束并生成纪要'}
          </button>
        ) : null}
      </footer>
    </section>
  );
}

function CollaboratorTransferOption({
  option,
  selected = false,
  existing = false,
  onSelect,
  onMove
}: {
  option: CollaboratorPickerOption;
  selected?: boolean;
  existing?: boolean;
  onSelect?: () => void;
  onMove?: () => void;
}) {
  return (
    <button
      type="button"
      role="option"
      aria-selected={existing || selected}
      aria-disabled={existing}
      className={`agent-home-collaborator-option${selected ? ' is-selected' : ''}${existing ? ' is-existing' : ''}`}
      onClick={onSelect}
      onDoubleClick={onMove}
    >
      <span className="agent-home-collaborator-check" aria-hidden>
        <Check size={13} />
      </span>
      <span className={`agent-home-collaborator-option-avatar is-${option.type}`} aria-hidden>
        {option.type === 'human' ? <UserRound size={18} /> : <Bot size={18} />}
      </span>
      <span className="agent-home-collaborator-option-copy">
        <strong>{option.name}</strong>
        <small>
          {option.type === 'human' && option.detail.includes('@') ? <Mail size={12} /> : null}
          {option.detail}
        </small>
      </span>
      <span className={`agent-home-collaborator-type is-${option.type}`}>
        {existing ? '已加入' : option.type === 'human' ? '人类' : '智能体'}
      </span>
    </button>
  );
}

function collaborationChannelStatusLabel(status: CollaborationRuntimeStatus): string {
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

function runErrorCode(error: unknown): string {
  if (!error || typeof error !== 'object') return '';
  const value = error as { code?: unknown; body?: { code?: unknown } };
  return typeof value.body?.code === 'string'
    ? value.body.code
    : typeof value.code === 'string'
      ? value.code
      : '';
}

function attachmentErrorText(error: unknown): string {
  switch (runErrorCode(error)) {
    case 'attachment_too_large':
      return '文件过大，无法上传';
    case 'attachment_format_unsupported':
      return '暂不支持这种文件格式';
    case 'attachment_unreadable':
      return '无法从文件中解析出可用内容';
    case 'attachment_invalid':
      return '文件无效，请重新选择';
    case 'attachment_unavailable':
      return '附件服务暂时不可用';
    case 'network':
      return '上传连接中断，请重试';
    default:
      return '上传或解析失败';
  }
}

function CollaborationUsageRing({
  meter = 'run',
  layout = 'trigger',
  caption,
  run,
  runUsage,
  collaborationUsage,
  collaborationUsageLoading,
  collaborationUsageError,
  contextLength
}: {
  meter?: 'run' | 'collaboration';
  layout?: 'trigger' | 'page';
  caption?: string;
  run?: CollaborationRunView;
  runUsage?: CollaborationRunView['usage'];
  collaborationUsage?: CollaborationUsageView;
  collaborationUsageLoading?: boolean;
  collaborationUsageError?: boolean;
  contextLength: number;
}) {
  const usedTokens =
    meter === 'collaboration' ? (collaborationUsage?.tokens ?? 0) : (runUsage?.tokens ?? 0);
  const ratio = contextLength > 0 ? Math.min(1, usedTokens / contextLength) : 0;
  const size = 14;
  const stroke = 1.75;
  const radius = (size - stroke) / 2;
  const circumference = 2 * Math.PI * radius;
  const offset = circumference * (1 - ratio);
  const directUsageWasNotRecorded = Boolean(
    run &&
    run.strategy === 'direct' &&
    run.presentation.lifecycle === 'terminal' &&
    runUsage?.tokens === 0
  );
  const runUsageDetailsWereNotRecorded = Boolean(
    runUsage &&
    runUsage.tokens > 0 &&
    (runUsage.promptTokens ?? 0) === 0 &&
    (runUsage.completionTokens ?? 0) === 0 &&
    (runUsage.cacheHitTokens ?? 0) === 0
  );
  const collaborationUsageDetailsWereNotRecorded = Boolean(
    collaborationUsage &&
    collaborationUsage.tokens > 0 &&
    (collaborationUsage.promptTokens ?? 0) === 0 &&
    (collaborationUsage.completionTokens ?? 0) === 0 &&
    (collaborationUsage.cacheHitTokens ?? 0) === 0
  );

  const details = (
    <div
      className="agent-home-usage-panel"
      aria-label={layout === 'page' ? '协作用量详情' : '执行与协作用量'}
    >
      <header className="agent-home-usage-popover-head">
        <strong>用量</strong>
        <small>
          {meter === 'collaboration'
            ? collaborationUsage
              ? `${formatTokenCount(collaborationUsage.tokens)} Token`
              : collaborationUsageLoading
                ? '正在读取…'
                : '待统计'
            : contextLength > 0
              ? `${formatTokenCount(usedTokens)} / ${formatTokenCount(contextLength)}`
              : usedTokens
                ? `${formatTokenCount(usedTokens)} Token`
                : '待执行'}
        </small>
      </header>
      <div className="agent-home-usage-list">
        {runUsage ? (
          <>
            {layout === 'page' ? (
              <div className="is-heading">
                <span>本轮</span>
              </div>
            ) : null}
            <div>
              <span>本轮总 Token</span>
              <strong>
                {directUsageWasNotRecorded ? '历史未记录' : formatTokenCount(runUsage.tokens)}
              </strong>
            </div>
            <div>
              <span>输入 Token</span>
              <strong>
                {runUsageDetailsWereNotRecorded
                  ? '历史未记录'
                  : formatTokenCount(runUsage.promptTokens ?? 0)}
              </strong>
            </div>
            <div>
              <span>输出 Token</span>
              <strong>
                {runUsageDetailsWereNotRecorded
                  ? '历史未记录'
                  : formatTokenCount(runUsage.completionTokens ?? 0)}
              </strong>
            </div>
            <div>
              <span>缓存命中 Token</span>
              <strong>
                {runUsageDetailsWereNotRecorded
                  ? '历史未记录'
                  : formatTokenCount(runUsage.cacheHitTokens ?? 0)}
              </strong>
            </div>
            <div>
              <span>本轮计费</span>
              <strong>
                {directUsageWasNotRecorded
                  ? '历史未记录'
                  : formatCostMicros(runUsage.costMicros, runUsage.tokens)}
              </strong>
            </div>
            <div>
              <span>智能体交接</span>
              <strong>{runUsage.handoffs} 次</strong>
            </div>
            <div>
              <span>重新规划</span>
              <strong>{runUsage.replans} 次</strong>
            </div>
          </>
        ) : (
          <p className="agent-home-disclosure-empty">尚无本轮用量</p>
        )}
        {collaborationUsage ? (
          <>
            {layout === 'page' ? (
              <div className="is-heading">
                <span>协作累计</span>
              </div>
            ) : null}
            <div className={layout === 'page' ? undefined : 'is-section'}>
              <span>协作累计总 Token</span>
              <strong>{formatTokenCount(collaborationUsage.tokens)}</strong>
            </div>
            <div>
              <span>累计输入 Token</span>
              <strong>
                {collaborationUsageDetailsWereNotRecorded
                  ? '历史未记录'
                  : formatTokenCount(collaborationUsage.promptTokens ?? 0)}
              </strong>
            </div>
            <div>
              <span>累计输出 Token</span>
              <strong>
                {collaborationUsageDetailsWereNotRecorded
                  ? '历史未记录'
                  : formatTokenCount(collaborationUsage.completionTokens ?? 0)}
              </strong>
            </div>
            <div>
              <span>累计缓存命中 Token</span>
              <strong>
                {collaborationUsageDetailsWereNotRecorded
                  ? '历史未记录'
                  : formatTokenCount(collaborationUsage.cacheHitTokens ?? 0)}
              </strong>
            </div>
            <div>
              <span>协作累计计费</span>
              <strong>
                {formatCostMicros(collaborationUsage.costMicros, collaborationUsage.tokens)}
              </strong>
            </div>
            <div>
              <span>已完成执行</span>
              <strong>{collaborationUsage.runsCount} 轮</strong>
            </div>
          </>
        ) : collaborationUsageLoading ? (
          <p className="agent-home-disclosure-empty">正在读取协作用量…</p>
        ) : collaborationUsageError ? (
          <p className="agent-home-disclosure-empty is-error">协作用量读取失败</p>
        ) : null}
      </div>
    </div>
  );

  if (layout === 'page') return details;

  return (
    <Popover
      trigger="click"
      placement={meter === 'collaboration' ? 'bottomLeft' : 'topRight'}
      arrow={false}
      classNames={{ root: 'agent-home-usage-popover' }}
      content={details}
    >
      <button
        type="button"
        className={`agent-home-usage-ring${caption ? ' is-labeled' : ''}`}
        aria-label={meter === 'collaboration' ? '协作用量' : '上下文用量'}
      >
        <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} aria-hidden>
          <circle
            cx={size / 2}
            cy={size / 2}
            r={radius}
            fill="none"
            stroke="currentColor"
            strokeWidth={stroke}
            className="agent-home-usage-ring-track"
          />
          <circle
            cx={size / 2}
            cy={size / 2}
            r={radius}
            fill="none"
            stroke="currentColor"
            strokeWidth={stroke}
            strokeLinecap="round"
            strokeDasharray={circumference}
            strokeDashoffset={offset}
            transform={`rotate(-90 ${size / 2} ${size / 2})`}
            className="agent-home-usage-ring-value"
          />
        </svg>
        {caption ? <small>{caption}</small> : null}
      </button>
    </Popover>
  );
}

function CollaborationHeaderRail({
  icon: Icon,
  title,
  count,
  onClose,
  children
}: {
  icon: LucideIcon;
  title: string;
  count?: string | number;
  onClose: () => void;
  children: ReactNode;
}) {
  return (
    <aside className="agent-home-status" aria-label={title}>
      <div className="agent-home-status-body">
        <section className="agent-home-collaborators" aria-labelledby="header-rail-title">
          <header className="agent-home-collaborators-heading">
            <Icon size={15} aria-hidden />
            <h2 id="header-rail-title">{title}</h2>
            {count !== undefined ? <small>{count}</small> : null}
            <button type="button" aria-label={`关闭${title}`} onClick={onClose}>
              <X size={15} aria-hidden />
            </button>
          </header>
          {children}
        </section>
      </div>
    </aside>
  );
}

function mergeLifecycleEvents(
  current: CollaborationRunLifecycleEvent[],
  incoming: CollaborationRunLifecycleEvent
): CollaborationRunLifecycleEvent[] {
  const key = (event: CollaborationRunLifecycleEvent) =>
    `${event.runId}\u0000${event.lifecycle}\u0000${event.cycleId}`;
  const byCycle = new Map(current.map((event) => [key(event), event]));
  const previous = byCycle.get(key(incoming));
  if (!previous || incoming.sequence >= previous.sequence) {
    byCycle.set(key(incoming), incoming);
  }
  return [...byCycle.values()].sort((left, right) => left.sequence - right.sequence).slice(-128);
}

function createLocalKey(kind: string): string {
  return `local-${kind}-${Date.now().toString(16)}-${Math.random().toString(16).slice(2)}`;
}

function resolveComposerAgentIds(
  agentNames: string[],
  selectedParticipants: ComposerParticipant[],
  catalog: Array<{ id: string; name: string }>
): string[] {
  const idsByName = new Map<string, string>();
  for (const agent of catalog) {
    const name = agent.name.trim();
    if (name) idsByName.set(name, agent.id);
  }
  for (const participant of selectedParticipants) {
    if (participant.kind === 'agent' && participant.name.trim()) {
      idsByName.set(participant.name.trim(), participant.id);
    }
  }
  return [
    ...new Set(
      agentNames.flatMap((name) => {
        const id = idsByName.get(name);
        return id ? [id] : [];
      })
    )
  ];
}

function compactCommandHandlingOutcome(
  result?: { memoryStatus?: string },
  errorCode?: string
): Pick<ComposerCommandProcessRow, 'status' | 'outcome'> {
  if (errorCode === 'collaboration_run_conflict') {
    return { status: 'failed', outcome: '当前轮未结束' };
  }
  if (errorCode) {
    return { status: 'failed', outcome: '未成功' };
  }
  if (result?.memoryStatus === 'failed') {
    return { status: 'failed', outcome: '未能归并协作记忆' };
  }
  if (result?.memoryStatus === 'unavailable') {
    return { status: 'failed', outcome: '协作记忆暂不可用' };
  }
  if (result?.memoryStatus === 'unchanged') {
    return { status: 'succeeded', outcome: '协作记忆无需更新' };
  }
  return { status: 'succeeded', outcome: '已归并到协作记忆' };
}

function patchComposerCommandHandling(
  turns: ComposerCommandTurnView[],
  turnId: string,
  handling: Pick<ComposerCommandProcessRow, 'status' | 'outcome'>
): ComposerCommandTurnView[] {
  return turns.map((turn) =>
    turn.id === turnId
      ? {
          ...turn,
          process: turn.process.map((row, index) =>
            index === turn.process.length - 1 ? { ...row, ...handling } : row
          )
        }
      : turn
  );
}

function ComposerCommandProcess({ turn }: { turn: ComposerCommandTurnView }) {
  return (
    <ol className="collaboration-command-process" aria-label="指令处理">
      {turn.process.map((row) => (
        <li
          className={`collaboration-process-line is-${row.status}${
            row.status === 'running' ? ' is-running' : ''
          }`}
          key={row.id}
        >
          <p
            className={`collaboration-process-text${row.status === 'running' ? ' is-running' : ''}`}
          >
            <span className="collaboration-call-verb">{row.verb}</span>
            <span className="collaboration-call-file is-static">{row.object}</span>
            {row.outcome ? <span className="collaboration-call-outcome">{row.outcome}</span> : null}
          </p>
        </li>
      ))}
    </ol>
  );
}

function mergeCollaborationRunUserInputs(
  durable?: CollaborationRunUserInputView[],
  optimistic?: CollaborationRunUserInputView[]
): CollaborationRunUserInputView[] | undefined {
  const merged: CollaborationRunUserInputView[] = [];
  const seen = new Set<string>();
  for (const input of [...(durable ?? []), ...(optimistic ?? [])]) {
    if (seen.has(input.id)) continue;
    seen.add(input.id);
    merged.push(input);
  }
  return merged.length ? merged : undefined;
}

function formatTokenCount(tokens: number): string {
  return new Intl.NumberFormat('en-US').format(Math.round(tokens));
}

function formatCostMicros(costMicros: number, tokens = 0): string {
  if (costMicros === 0 && tokens > 0) return '未计费';
  return `${new Intl.NumberFormat('zh-CN').format(costMicros)} 微单位`;
}

function runResultText(result: unknown): string {
  if (typeof result === 'string') return result.trim();
  if (!result || typeof result !== 'object' || Array.isArray(result)) return '';
  const value = result as Record<string, unknown>;
  for (const key of ['answer', 'content', 'text', 'result', 'output']) {
    if (typeof value[key] === 'string' && value[key].trim()) return value[key].trim();
  }
  return '';
}

function CollaborationMessageFrame({
  role,
  ariaLabel,
  messageId,
  history = false,
  children
}: {
  role: 'user' | 'assistant';
  author: string;
  ariaLabel: string;
  messageId?: string;
  history?: boolean;
  children: ReactNode;
}) {
  return (
    <section
      className={`agent-home-run-message agent-home-${role}-message${history ? ' agent-home-message-history' : ''}`}
      aria-label={ariaLabel}
      data-surface="message"
      data-user-message-id={role === 'user' ? messageId : undefined}
    >
      <div>{children}</div>
    </section>
  );
}

function CollaborationUserMessageBody({
  content,
  attachments = [],
  previewUrls,
  onOpenAttachment,
  attachmentCount
}: {
  content: string;
  attachments?: AgentAttachmentView[];
  previewUrls?: Record<string, string>;
  onOpenAttachment?: (attachment: AgentAttachmentView) => void;
  attachmentCount?: number;
}) {
  const count = attachmentCount ?? attachments.length;
  const cards =
    attachments.length && onOpenAttachment ? (
      <CollaborationAttachmentCards
        attachments={attachments}
        previewUrls={previewUrls}
        onOpen={onOpenAttachment}
      />
    ) : null;
  const meeting = meetingMessagePresentation(content);
  if (meeting) {
    return (
      <>
        <small className="collaboration-run-user-input-label">{meeting.label}</small>
        {meeting.content || cards ? (
          <div
            className={`agent-home-assistant-reply agent-home-user-reply${cards ? ' has-attachments' : ''}`}
          >
            {meeting.content ? <AgentMessageContent content={meeting.content} /> : null}
            {cards}
          </div>
        ) : null}
      </>
    );
  }
  const { tags, rest } = extractComposerTaggedPrompt(content);
  const visibleRest = visibleComposerMessage(rest, count);
  if (!tags.length && !visibleRest && !cards) return null;
  return (
    <div
      className={`agent-home-assistant-reply agent-home-user-reply${cards ? ' has-attachments' : ''}`}
    >
      {tags.length || visibleRest ? (
        <ComposerTaggedContent
          content={content}
          rest={visibleRest ? <AgentMessageContent content={visibleRest} /> : null}
        />
      ) : null}
      {cards}
    </div>
  );
}

function CollaborationMessageActions({
  role,
  selected,
  onCopy,
  onEdit,
  onToggleReference
}: {
  role: 'user' | 'assistant';
  selected: boolean;
  onCopy: () => void;
  onEdit?: () => void;
  onToggleReference: () => void;
}) {
  return (
    <div
      className="agent-home-reply-actions"
      aria-label={role === 'user' ? '用户消息操作' : '回复操作'}
    >
      {role === 'assistant' ? (
        <>
          <button type="button" aria-label="赞同回复">
            <ThumbsUp size={15} aria-hidden />
          </button>
          <button type="button" aria-label="不赞同回复">
            <ThumbsDown size={15} aria-hidden />
          </button>
        </>
      ) : null}
      <button type="button" aria-label={role === 'user' ? '复制消息' : '复制回复'} onClick={onCopy}>
        <Copy size={15} aria-hidden />
      </button>
      {onEdit ? (
        <button type="button" aria-label="编辑消息" onClick={onEdit}>
          <Pencil size={15} aria-hidden />
        </button>
      ) : null}
      <button
        type="button"
        aria-label={selected ? '取消引用消息' : '引用消息'}
        aria-pressed={selected}
        className={selected ? 'is-selected' : undefined}
        onClick={onToggleReference}
      >
        <AtSign size={15} aria-hidden />
      </button>
    </div>
  );
}

function CollaborationAttachmentCards({
  attachments,
  previewUrls = {},
  onOpen
}: {
  attachments: AgentAttachmentView[];
  previewUrls?: Record<string, string>;
  onOpen: (attachment: AgentAttachmentView) => void;
}) {
  const [expanded, setExpanded] = useState(false);
  if (!attachments.length) return null;
  const collapsed = attachments.length > USER_MESSAGE_ATTACHMENT_PREVIEW_LIMIT && !expanded;
  const visible = collapsed
    ? attachments.slice(0, USER_MESSAGE_ATTACHMENT_PREVIEW_LIMIT)
    : attachments;
  const hiddenCount = attachments.length - visible.length;
  return (
    <div className="agent-home-message-attachments" aria-label="消息附件">
      <div className="agent-home-message-attachment-list">
        {visible.map((attachment) => {
          const kind = composerAttachmentKind(attachment.name, attachment.mediaType);
          const badge = attachmentTypeBadge(attachment.name, kind);
          const previewUrl =
            previewUrls[attachment.id] &&
            isImageComposerAttachment(attachment.name, attachment.mediaType)
              ? previewUrls[attachment.id]
              : undefined;
          const sizeLabel = [
            formatAttachmentSize(attachment.sizeBytes),
            attachment.truncated ? '已截断' : ''
          ]
            .filter(Boolean)
            .join(' · ');
          return (
            <button
              key={attachment.id}
              type="button"
              className={`agent-home-message-attachment${previewUrl ? ' is-image' : ''}`}
              aria-label={`预览附件 ${attachment.name}`}
              title={`${attachment.name} · ${sizeLabel}`}
              onClick={() => onOpen(attachment)}
            >
              {previewUrl ? (
                <img src={previewUrl} alt="" className="agent-home-message-attachment-thumb" />
              ) : (
                <span className={`agent-home-message-attachment-icon is-${badge.tone}`} aria-hidden>
                  {badge.letter}
                </span>
              )}
              <span>
                <b>{attachment.name}</b>
                <small>{sizeLabel || '文件'}</small>
              </span>
            </button>
          );
        })}
      </div>
      {hiddenCount > 0 ? (
        <button
          type="button"
          className="agent-home-message-attachment-more"
          onClick={() => setExpanded(true)}
        >
          还有 {hiddenCount} 个附件
        </button>
      ) : null}
      {expanded && attachments.length > USER_MESSAGE_ATTACHMENT_PREVIEW_LIMIT ? (
        <button
          type="button"
          className="agent-home-message-attachment-more"
          onClick={() => setExpanded(false)}
        >
          收起附件
        </button>
      ) : null}
    </div>
  );
}

function CollaborationTurnThread({
  turns,
  liveRun,
  pendingReply,
  selectedReferenceIds,
  previewUrls = {},
  onOpenAttachment,
  onCopy,
  onEdit,
  onToggleReference,

  onOpenPlugins,
  onHumanHelpSubmit,
  onSuggestionSelect,
  renderInteraction,
  onStopWaiting,
  stoppingWait,
  streaming = false,
  collaborationId,
  currentUserMessageId,
  currentPrompt,
  currentAttachments
}: {
  turns: CollaborationRunHistoryItemView[];
  liveRun?: CollaborationRunView;
  pendingReply?: string;
  selectedReferenceIds: string[];
  previewUrls?: Record<string, string>;
  onOpenAttachment: (attachment: AgentAttachmentView) => void;
  onCopy: (content: string) => void | Promise<void>;
  onEdit: (content: string) => void;
  onToggleReference: (reference: ComposerMessageReference) => void;

  onOpenPlugins?: () => void;
  onHumanHelpSubmit?: (answer: string) => void;
  onSuggestionSelect?: (suggestion: string) => void;
  renderInteraction?: (item: CollaborationInteractionItem) => ReactNode;
  onStopWaiting?: (run: CollaborationRunView) => void | Promise<void>;
  stoppingWait?: boolean;
  streaming?: boolean;
  collaborationId?: string;
  currentUserMessageId?: string;
  currentPrompt?: string;
  currentAttachments?: AgentAttachmentView[];
}) {
  const origin = turns[0];
  if (!origin) return null;
  const followUps = turns.slice(1);
  const last = turns[turns.length - 1]!;
  const live = Boolean(liveRun && last.runId === liveRun.runId);
  const originIsLive = Boolean(liveRun && origin.runId === liveRun.runId && !followUps.length);
  const showOriginUser = !isAskHumanHelpReply(origin.message);
  const originUserMessageId = originIsLive ? (currentUserMessageId ?? origin.runId) : origin.runId;
  const originPrompt = originIsLive ? (currentPrompt ?? origin.message) : origin.message;
  const originAttachments = originIsLive
    ? (currentAttachments ?? origin.attachments ?? [])
    : (origin.attachments ?? []);
  const originUserReference: ComposerMessageReference = {
    id: originIsLive && collaborationId ? `${collaborationId}:user` : `${origin.runId}:user`,
    role: 'user',
    author: '你',
    content: originPrompt
  };
  const originMeetingPresentation = meetingMessagePresentation(originPrompt);
  const nestedAfter = (
    <>
      {followUps.map((turn, index) => {
        const isLast = index === followUps.length - 1;
        const turnLive = Boolean(live && isLast && liveRun);
        return (
          <div key={turn.runId} className="collaboration-run-continuation">
            <AskHumanHelpNestedReply content={turn.message} />
            <CollaborationRunMessages
              run={turnLive ? liveRun : turn}
              renderUserInputAttachments={(files) => (
                <CollaborationAttachmentCards
                  attachments={files}
                  previewUrls={previewUrls}
                  onOpen={onOpenAttachment}
                />
              )}
              contextLabel={meetingMessagePresentation(turn.message)?.responseLabel}
              continuation
              hasContinuation={!isLast || Boolean(pendingReply)}
              history={!turnLive}
              hideAskHumanHelp={!turnLive}
              selectedReferenceIds={selectedReferenceIds}
              onCopy={onCopy}
              onToggleReference={onToggleReference}
              onHumanHelpSubmit={turnLive ? onHumanHelpSubmit : undefined}
              onSuggestionSelect={turnLive ? onSuggestionSelect : undefined}
              renderInteraction={turnLive ? renderInteraction : undefined}
              onOpenPlugins={turnLive ? onOpenPlugins : undefined}
              onStopWaiting={turnLive ? onStopWaiting : undefined}
              stoppingWait={turnLive && stoppingWait}
              streaming={turnLive ? streaming : false}
            />
          </div>
        );
      })}
      {pendingReply ? (
        <>
          <AskHumanHelpNestedReply content={pendingReply} />
          <CollaborationRunMessages
            continuation
            streaming={streaming}
            selectedReferenceIds={selectedReferenceIds}
            onCopy={onCopy}
            onToggleReference={onToggleReference}
          />
        </>
      ) : null}
    </>
  );
  const hasNestedAfter = followUps.length > 0 || Boolean(pendingReply);

  return (
    <>
      {showOriginUser ? (
        <CollaborationMessageFrame
          role="user"
          author="你"
          ariaLabel={originIsLive ? '用户消息' : '历史用户消息'}
          messageId={originUserMessageId}
          history={!originIsLive}
        >
          <CollaborationUserMessageBody
            content={originPrompt}
            attachments={originAttachments}
            previewUrls={previewUrls}
            onOpenAttachment={onOpenAttachment}
          />
          <CollaborationMessageActions
            role="user"
            selected={selectedReferenceIds.includes(originUserReference.id)}
            onCopy={() => void onCopy(originPrompt)}
            onEdit={() => onEdit(originPrompt)}
            onToggleReference={() => onToggleReference(originUserReference)}
          />
        </CollaborationMessageFrame>
      ) : null}
      <CollaborationRunMessages
        key={origin.runId}
        run={originIsLive ? liveRun : origin}
        renderUserInputAttachments={(files) => (
          <CollaborationAttachmentCards
            attachments={files}
            previewUrls={previewUrls}
            onOpen={onOpenAttachment}
          />
        )}
        contextLabel={originMeetingPresentation?.responseLabel}
        history={!originIsLive}
        hideAskHumanHelp={hasNestedAfter || !originIsLive}
        nestedAfter={hasNestedAfter ? nestedAfter : null}
        selectedReferenceIds={selectedReferenceIds}
        onCopy={onCopy}
        onToggleReference={onToggleReference}
        onHumanHelpSubmit={originIsLive ? onHumanHelpSubmit : undefined}
        onSuggestionSelect={originIsLive ? onSuggestionSelect : undefined}
        renderInteraction={originIsLive ? renderInteraction : undefined}
        onOpenPlugins={originIsLive ? onOpenPlugins : undefined}
        onStopWaiting={originIsLive ? onStopWaiting : undefined}
        stoppingWait={originIsLive && stoppingWait}
        streaming={originIsLive ? streaming : false}
      />
    </>
  );
}

function CollaborationMessageLocator({
  items,
  activeId,
  onSelect
}: {
  items: CollaborationUserMessageLocatorItem[];
  activeId?: string;
  onSelect: (messageID: string) => void;
}) {
  const [expanded, setExpanded] = useState(false);
  return (
    <nav
      className={`agent-home-message-locator${expanded ? ' is-expanded' : ''}`}
      aria-label="用户发言定位"
      aria-expanded={expanded}
      onMouseEnter={() => setExpanded(true)}
      onMouseLeave={() => setExpanded(false)}
      onFocusCapture={() => setExpanded(true)}
      onBlurCapture={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget)) setExpanded(false);
      }}
    >
      <div className="agent-home-message-locator-list">
        {items.map((item, index) => {
          const active = item.id === activeId;
          const preview = messageReferencePreview(item.content);
          return (
            <button
              key={item.id}
              type="button"
              className={active ? 'is-active' : undefined}
              aria-current={active ? 'location' : undefined}
              aria-label={`定位到第 ${index + 1} 条发言：${preview}`}
              title={preview}
              onClick={() => onSelect(item.id)}
            >
              <span className="agent-home-message-locator-label">{preview}</span>
              <span className="agent-home-message-locator-tick" aria-hidden />
            </button>
          );
        })}
      </div>
    </nav>
  );
}

function messageReferencePreview(content: string): string {
  const normalized = content.replace(/\s+/gu, ' ').trim();
  const characters = Array.from(normalized);
  return characters.length > 28 ? `${characters.slice(0, 28).join('')}…` : normalized;
}

function runReplyText(run: Pick<CollaborationRunHistoryItemView, 'result' | 'steps'>): string {
  return runResultText(run.result) || latestStepReply(run.steps) || streamedRunReply(run.steps);
}

function preferRunHistoryItem(
  existing: CollaborationRunHistoryItemView | undefined,
  incoming: CollaborationRunHistoryItemView
): CollaborationRunHistoryItemView {
  if (!existing) return incoming;
  if (runReplyText(incoming) || !runReplyText(existing)) return incoming;
  return existing;
}

function mergeRunHistory(
  ...groups: CollaborationRunHistoryItemView[][]
): CollaborationRunHistoryItemView[] {
  const byID = new Map<string, CollaborationRunHistoryItemView>();
  groups.flat().forEach((turn) => {
    byID.set(turn.runId, preferRunHistoryItem(byID.get(turn.runId), turn));
  });
  return [...byID.values()].sort((left, right) => {
    const created = Date.parse(left.createdAt) - Date.parse(right.createdAt);
    return created || left.runId.localeCompare(right.runId);
  });
}

function latestStepReply(steps: CollaborationRunStepView[]): string {
  for (const step of [...steps].reverse()) {
    const reply = runResultText(step.output);
    if (reply) return reply;
  }
  return '';
}

function streamedRunReply(steps: CollaborationRunStepView[]): string {
  return streamedRunText(steps, 'answer');
}

export function streamedRunText(
  steps: CollaborationRunStepView[],
  kind: 'reasoning' | 'answer'
): string {
  // Non-platform steps carry provider-local `sequence` indexes that restart per
  // step and turn, so sequences must never be compared across different steps.
  // Pick the streaming step by its most recent delta activity, then order that
  // step's deltas by (turn, sequence).
  let selected: CollaborationRunStepView['outputDeltas'] = [];
  let selectedAt = Number.NaN;
  steps.forEach((step) => {
    const deltas = step.outputDeltas ?? [];
    if (!deltas.length) return;
    const latest = Math.max(...deltas.map((delta) => Date.parse(delta.createdAt)));
    if (!Number.isFinite(latest)) return;
    if (!Number.isFinite(selectedAt) || latest >= selectedAt) {
      selectedAt = latest;
      selected = deltas;
    }
  });
  if (!selected.length) return '';
  const currentTurn = Math.max(...selected.map((delta) => delta.turn));
  return selected
    .filter((delta) => delta.kind === kind && (kind === 'answer' || delta.turn === currentTurn))
    .sort((left, right) => left.turn - right.turn || left.sequence - right.sequence)
    .map((delta) => delta.text)
    .join('');
}

const COLLABORATION_TITLE_MAX_CHARS = 42;

function collaborationTitle(message: string): string {
  const normalized = message.trim();
  const characters = Array.from(normalized);
  return characters.length > COLLABORATION_TITLE_MAX_CHARS
    ? `${characters.slice(0, COLLABORATION_TITLE_MAX_CHARS).join('')}…`
    : normalized;
}

const COLLABORATION_RAIL_META_KEY = 'tlaic.collaborationRailMeta';

interface CollaborationRailMeta {
  titles: Record<string, string>;
}

function emptyCollaborationRailMeta(): CollaborationRailMeta {
  return { titles: {} };
}

function readCollaborationRailMeta(): CollaborationRailMeta {
  try {
    const raw = window.localStorage.getItem(COLLABORATION_RAIL_META_KEY);
    if (!raw) return emptyCollaborationRailMeta();
    const parsed = JSON.parse(raw) as Partial<CollaborationRailMeta>;
    return {
      titles:
        parsed.titles && typeof parsed.titles === 'object' && !Array.isArray(parsed.titles)
          ? Object.fromEntries(
              Object.entries(parsed.titles).filter(
                (entry): entry is [string, string] => typeof entry[1] === 'string'
              )
            )
          : {}
    };
  } catch {
    return emptyCollaborationRailMeta();
  }
}

function writeCollaborationRailMeta(meta: CollaborationRailMeta) {
  try {
    window.localStorage.setItem(COLLABORATION_RAIL_META_KEY, JSON.stringify(meta));
  } catch {
    // Server-owned names and records remain authoritative when browser storage is unavailable.
  }
}

function sameWorkspaceCollaborations(
  left: WorkspaceCollaboration[],
  right: WorkspaceCollaboration[]
): boolean {
  if (left.length !== right.length) return false;
  return left.every((item, index) => {
    const other = right[index];
    return (
      item.id === other.id &&
      item.collaborationId === other.collaborationId &&
      item.purpose === other.purpose &&
      item.activeRunId === other.activeRunId &&
      item.status === other.status &&
      item.waitingForEvent === other.waitingForEvent &&
      item.title === other.title &&
      item.updatedAt === other.updatedAt &&
      item.participation === other.participation
    );
  });
}

function overlayWorkspaceCollaboration(
  collaboration: WorkspaceCollaboration,
  meta: CollaborationRailMeta
): WorkspaceCollaboration {
  // A durable server name takes precedence over titles saved by older clients.
  if (collaboration.generatedTitle) return collaboration;
  const customTitle = meta.titles[collaboration.collaborationId]?.trim();
  if (!customTitle) return collaboration;
  return { ...collaboration, title: collaborationTitle(customTitle) };
}

function collaborationRoutePath(
  purpose: CollaborationPurpose,
  collaborationId: string,
  searchParams: URLSearchParams
): string {
  return purpose === 'general'
    ? agentCollaborationPath(collaborationId, searchParams)
    : collaborationPurposePath(purpose, collaborationId);
}

function collaborationIsRunning(collaboration: WorkspaceCollaboration): boolean {
  if (collaboration.createStreaming) return true;
  switch (collaboration.status) {
    case 'launching':
    case 'received':
    case 'planning':
    case 'queued':
    case 'running':
    case 'pausing':
    case 'interrupting':
    case 'cancelling':
      return true;
    default:
      return false;
  }
}

function collaborationCanDelete(collaboration: WorkspaceCollaboration): boolean {
  if (collaboration.createStreaming) return false;
  switch (collaboration.status) {
    case 'succeeded':
    case 'partial':
    case 'failed':
    case 'cancelled':
      return true;
    default:
      return false;
  }
}

function CollaborationHistoryItem({
  collaboration,
  active,
  running,
  waitingApproval,
  waitingInput,
  waitingForEvent,
  onOpen,
  onRename,
  onCopy,
  onDelete
}: {
  collaboration: WorkspaceCollaboration;
  active: boolean;
  running: boolean;
  waitingApproval: boolean;
  waitingInput: boolean;
  waitingForEvent: boolean;
  onOpen: () => void;
  onRename: () => void;
  onCopy: () => void;
  onDelete: () => void;
}) {
  const purposeLabel = collaborationPurposeLabel(collaboration.purpose);
  return (
    <Dropdown
      trigger={['contextMenu']}
      menu={{
        items: [
          { key: 'rename', icon: <Pencil size={14} aria-hidden />, label: '重命名' },
          { key: 'copy', icon: <Copy size={14} aria-hidden />, label: '复制' },
          { key: 'delete', danger: true, icon: <Trash2 size={14} aria-hidden />, label: '删除' }
        ],
        onClick: ({ key, domEvent }) => {
          domEvent.stopPropagation();
          if (key === 'rename') onRename();
          if (key === 'copy') onCopy();
          if (key === 'delete') onDelete();
        }
      }}
    >
      <button
        type="button"
        className={
          active
            ? 'agent-home-history-item agent-home-history-item-active'
            : 'agent-home-history-item'
        }
        aria-current={active ? 'page' : undefined}
        aria-label={
          purposeLabel ? `${collaboration.title}，用途：${purposeLabel}` : collaboration.title
        }
        aria-description={
          waitingApproval
            ? '等待批准'
            : waitingInput
              ? '等待回复'
              : waitingForEvent
                ? '等待条件'
                : running
                  ? '运行中'
                  : undefined
        }
        onClick={onOpen}
      >
        <CollaborationAvatar seed={collaboration.collaborationId} size={22} />
        <span className="agent-home-history-copy">
          <span className="agent-home-history-title">
            <CollaborationTitle title={collaboration.title} />
          </span>
          {purposeLabel ? (
            <em className={`agent-home-history-purpose is-${collaboration.purpose}`} aria-hidden>
              {purposeLabel}
            </em>
          ) : null}
        </span>
        {waitingApproval ? (
          <em className="agent-home-history-approval" aria-label="等待批准">
            待批准
          </em>
        ) : waitingInput || waitingForEvent ? (
          <em className="agent-home-history-waiting" aria-hidden>
            {waitingInput ? '待回复' : '等待条件'}
          </em>
        ) : running ? (
          <em className="agent-home-history-running" aria-hidden>
            运行中
          </em>
        ) : null}
      </button>
    </Dropdown>
  );
}
