import { EnterpriseResourceMark } from '../basic/EnterpriseResourceMark';
import { UnifiedSearchInput } from '@keeco/components/basic/UnifiedSearchInput';
import { useHostFeature } from '../../shared/host/useHostFeature';
import { readHostBridge } from '../../shared/host/hostBridge';
import { streamingSpeechCaptureUnsupportedMessage } from './streamingSpeechCapture';
import { useDesktopWindow } from './DesktopWindowContext';
import { Button, ConfirmActionButton, Modal, Popover } from '@keeco/components/basic';
import type { LucideIcon } from 'lucide-react';
import {
  ArrowUp,
  AtSign,
  AudioLines,
  Blocks,
  Bot,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  ChevronsUpDown,
  Clock3,
  CornerDownRight,
  FileCode,
  FileImage,
  FileJson,
  FileSpreadsheet,
  FileText,
  GitFork,
  Hand,
  ListPlus,
  ListTodo,
  LoaderCircle,
  Mic,
  Paperclip,
  Pause,
  Pencil,
  Play,
  Plus,
  Presentation,
  ShieldAlert,
  ShieldCheck,
  Settings2,
  Sparkles,
  Square,
  TerminalSquare,
  Trash2,
  WandSparkles,
  X,
  ZoomIn
} from 'lucide-react';
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ClipboardEvent,
  type DragEvent,
  type KeyboardEvent,
  type ReactNode,
  type PointerEvent as ReactPointerEvent,
  type RefObject
} from 'react';
import { createPortal } from 'react-dom';
import type {
  AgentAttachmentView,
  CollaborationRuntimeStatus,
  ModelParameterControl,
  ModelParameterValue,
  ModelProtocol,
  ModelProtocolCapability
} from '../../shared/api';
import {
  ASR_PREFERENCE_CHANGED,
  fetchAsrPreference,
  type AsrPreferenceMode
} from '../../shared/api/asrStream';
import { BrandLogoAvatar, resolveModelProviderLogo } from '../../shared/brandLogos';
import { resolveModelParameterProfile } from '../../shared/modelParameters';
import { useCompactViewport } from '../../shared/hooks/useCompactViewport';
import { AgentComposer, AgentComposerInput, AgentComposerToolbar } from './AgentComposer';
import { AgentFullAccessConfirmation } from './AgentFullAccessConfirmation';
import './AgentInputComposer.css';
import { RuntimeModeMenu, type RuntimeModeControl } from './RuntimeModeMenu';
import { TaskModeMenu, type TaskModeSelection } from './TaskModeControl';
import {
  AGENT_COMPOSER_FILE_ACCEPT,
  composerAttachmentKind,
  dataTransferHasFiles,
  filesFromClipboard,
  filesFromDataTransfer,
  isImageComposerAttachment,
  type ComposerAttachmentKind
} from './composerAttachments';
import { useComposerOverlayPosition } from './composerOverlayPosition';
import {
  COMPOSER_SKILL_CATALOG,
  composerAgentToken,
  composerCommandToken,
  composerModeToken,
  composerSkillToken,
  composerTokenIndex,
  insertComposerToken,
  removeComposerToken
} from './composerTags';
import { useSpeechInput } from './useSpeechInput';
import { useStreamingSpeechInput } from './useStreamingSpeechInput';

type ModelMenuView = 'root' | 'model' | 'parameter';

export type AgentInputComposerPermissionMode = 'always_ask' | 'on_demand' | 'full_access';
export type AgentInputComposerThinkingMode = 'low' | 'standard' | 'high';
export type AgentInputComposerSpeedMode = 'fast' | 'balanced' | 'stable';
export type AgentInputComposerCollaborationMode = 'adaptive' | 'focused' | 'parallel';

export interface AgentInputComposerParticipant {
  id: string;
  kind: 'agent';
  name: string;
  description?: string;
}

export interface AgentInputComposerMessageReference {
  id: string;
  role: 'user' | 'assistant';
  author: string;
  content: string;
}

export interface AgentInputComposerContentReferenceItem {
  id: string;
  text: string;
}

export interface AgentInputComposerContentReference {
  id: string;
  title: string;
  location: string;
  detail?: string;
  items: AgentInputComposerContentReferenceItem[];
}

interface ComposerTrigger {
  kind: 'mention' | 'slash' | 'plus';
  query: string;
  start: number;
  end: number;
}

type PlusCascadeKey = 'agent' | 'skill' | 'command' | `capability:${string}`;

const collaborationPermissionLabels: Record<AgentInputComposerPermissionMode, string> = {
  always_ask: '请求批准',
  on_demand: '帮我批准',
  full_access: '完全访问'
};
const collaborationModeLabels: Record<AgentInputComposerCollaborationMode, string> = {
  adaptive: 'ReAct',
  focused: '顺序执行',
  parallel: '依赖并行'
};

const collaborationModeDescriptions: Record<AgentInputComposerCollaborationMode, string> = {
  adaptive: '执行一个动作，读取实际结果后再决定下一步',
  focused: '同时只运行一项任务，结束后再启动下一项',
  parallel: '建立调用依赖图，同时执行已就绪的调用'
};

const collaborationModeOptions: AgentInputComposerCollaborationMode[] = [
  'adaptive',
  'focused',
  'parallel'
];

const collaborationModeIcons: Record<AgentInputComposerCollaborationMode, LucideIcon> = {
  adaptive: WandSparkles,
  focused: ListTodo,
  parallel: GitFork
};

const composerQuickCommands = COMPOSER_SKILL_CATALOG;

export interface AgentInputComposerFeatures {
  suggestions: boolean;
  extensions: boolean;
  runtimeModes: boolean;
  files: boolean;
  agents: boolean;
  quickCommands: boolean;
  permission: boolean;
  model: boolean;
  voice: boolean;
  submit: boolean;
}

const defaultFeatures: AgentInputComposerFeatures = {
  suggestions: true,
  extensions: true,
  runtimeModes: true,
  files: true,
  agents: true,
  quickCommands: true,
  permission: true,
  model: true,
  voice: true,
  submit: true
};

export interface AgentInputComposerModelSource {
  enterpriseProvided?: boolean;
  personalDirect?: boolean;
  unavailableReason?: string;
  nativeProtocols?: readonly ModelProtocol[];
  modelCatalogId?: string;
  modelId: string;
  displayName?: string;
  upstreamModelId?: string;
  modelVendor?: string;
  providerName?: string;
  providerId?: string;
  providerKey?: string;
  providerKind?: string;
  baseUrl?: string;
  protocolCapabilities?: Partial<Record<ModelProtocol, ModelProtocolCapability>>;
}

interface AgentInputComposerModelOption {
  enterpriseProvided?: boolean;
  personalDirect?: boolean;
  unavailableReason?: string;
  value: string;
  label: string;
  providerName: string;
  providerKey?: string;
  logoCandidates: string[];
  searchText: string;
  system?: boolean;
}

export interface AgentInputComposerProviderSource {
  id: string;
  name: string;
  providerKey?: string;
  personal?: boolean;
  modelsLoaded?: boolean;
  loading?: boolean;
  error?: string;
  warning?: string;
}

interface AgentInputComposerModelProvider extends Omit<AgentInputComposerProviderSource, 'id'> {
  key: string;
  name: string;
  logoCandidates: string[];
  models: AgentInputComposerModelOption[];
}

export interface AgentInputComposerAttachment {
  localId: string;
  name: string;
  mediaType: string;
  sizeBytes: number;
  state: 'uploading' | 'ready' | 'error';
  attachment?: AgentAttachmentView;
  previewUrl?: string;
  error?: string;
}

export interface AgentInputComposerAgent {
  iconUrl?: string;
  badge?: string;
  aliases?: readonly string[];
  disabled?: boolean;
  actionLabel?: string;
  onUnavailable?: () => void;
  enterpriseProvided?: boolean;
  id: string;
  name: string;
  description?: string;
}

export interface AgentInputComposerExecutionAction {
  visible?: boolean;
  pending?: boolean;
  disabled?: boolean;
  label?: string;
  pendingLabel?: string;
  title?: string;
  onAction: () => void;
}

export interface AgentInputComposerDraftItem {
  id: string;
  text: string;
}

export interface AgentInputComposerExecution {
  busy: boolean;
  append?: {
    pending?: boolean;
    disabled?: boolean;
    /** Clears local candidate drafts when the collaboration identity changes. */
    queueKey?: string;
    onSteer: (text: string) => void | Promise<boolean | void>;
    onQueue: (text: string) => void | Promise<boolean | void>;
  };
  pause?: AgentInputComposerExecutionAction;
  continue?: AgentInputComposerExecutionAction;
  stop?: AgentInputComposerExecutionAction;
}

export type AgentInputComposerPluginControl = {
  count: number;
  accessibleLabel?: string;
  label?: string;
  detail?: string;
  disabled?: boolean;
  /** Shared session composition surface owned by the plugin controller. */
  panel?: ReactNode;
} & (
  { onOpen: () => void; capabilityGroupId?: never } | { capabilityGroupId: string; onOpen?: never }
);

export interface AgentInputComposerCommand {
  id: string;
  command?: string;
  nameZh?: string;
  nameEn?: string;
  name: string;
  description: string;
  disabled?: boolean;
  pending?: boolean;
  pendingName?: string;
  icon?: LucideIcon;
  /** Local UI action: execute without admitting a human message. */
  onExecute?: () => void;
  /** Session commands are admitted only at the start of a human message. */
  placement?: 'leading';
}

function composerHostCommandDescription(command: AgentInputComposerCommand): string {
  return command.nameEn
    ? `${command.command ?? composerCommandToken(command.id)} · ${command.nameEn} · ${command.description}`
    : command.description;
}

export interface AgentInputComposerExtensionAction {
  id: string;
  label: string;
  description: string;
  icon: LucideIcon;
  disabled?: boolean;
  onSelect: () => void;
}

export interface AgentInputComposerCapabilityItem {
  enterpriseProvided?: boolean;
  id: string;
  name: string;
  description?: string;
  /** Sub-heading the item is listed under, e.g. the plugin that provides a tool. */
  group?: string;
  /** One compact plugin chip for related operations; each stays editable in the picker. */
  selectionGroup?: { id: string; name: string };
  selected: boolean;
  disabled?: boolean;
  /** A selected item that can no longer be sent as-is; shown on its chip. */
  warning?: string;
}

/**
 * One kind of per-turn capability (skills, tools, …). The same group drives the
 * `+` flyout, the `/` search and the chips inside the input box, so every kind is
 * picked, shown and removed the same way.
 */
export interface AgentInputComposerCapabilityGroup {
  id: string;
  label: string;
  description: string;
  icon: LucideIcon;
  items: readonly AgentInputComposerCapabilityItem[];
  loading?: boolean;
  error?: string;
  emptyText?: string;
  /** Whole group unavailable for this turn; selected items can still be removed. */
  disabledReason?: string;
  limit?: number;
  /** Called when the user starts browsing, so catalogs can load lazily. */
  onOpen?: () => void;
  onReload?: () => void;
  onToggle: (item: AgentInputComposerCapabilityItem, selected: boolean) => void;
}

export interface AgentInputComposerProps {
  selectedCommand?: { item: AgentInputComposerCommand; onRemove(): void };
  ariaLabel?: string;
  className?: string;
  density?: 'comfortable' | 'compact';
  surfaceClassName?: string;
  settingsPlacement?: 'start' | 'end';
  inputRef?: RefObject<HTMLTextAreaElement | null>;
  inputAriaLabel?: string;
  inputDisabled?: boolean;
  value: string;
  onValueChange: (value: string) => void;
  onSubmit: () => void | Promise<void>;
  placeholder?: string;
  features?: Partial<AgentInputComposerFeatures>;
  suggestions?: readonly string[];
  onSuggestionSelect?: (suggestion: string) => void;
  interactionContent?: ReactNode;
  /** Rendered flush on top of the input box; the two share one border line. */
  attachedTop?: ReactNode;
  /** Lightweight context selectors above the input, separate from waiting panels. */
  contextControls?: ReactNode;
  meetingPreparation?: { onDismiss: () => void };
  connection?: {
    status: CollaborationRuntimeStatus;
    label: string;
  };
  commands?: readonly AgentInputComposerCommand[];
  extensionActions?: readonly AgentInputComposerExtensionAction[];
  capabilities?: readonly AgentInputComposerCapabilityGroup[];
  onCommandSelect?: (command: AgentInputComposerCommand) => void | Promise<void>;
  pluginControl?: AgentInputComposerPluginControl;
  leadingChrome?: ReactNode;
  /** Context staged with this message, rendered inside the input surface. */
  inputContext?: ReactNode;
  headerActions?: ReactNode;
  headerActionsAlign?: 'start' | 'end';
  usageMeter?: ReactNode;
  agents?: AgentInputComposerAgent[];
  agentsLoading?: boolean;
  selectedParticipants?: AgentInputComposerParticipant[];
  onSelectedParticipantsChange?: (participants: AgentInputComposerParticipant[]) => void;
  attachments?: AgentInputComposerAttachment[];
  onFilesSelected?: (files: File[]) => void | Promise<void>;
  onAttachmentPreview?: (attachment: AgentAttachmentView) => void;
  onAttachmentRemove?: (localId: string) => void;
  messageReferences?: AgentInputComposerMessageReference[];
  onMessageReferenceRemove?: (reference: AgentInputComposerMessageReference) => void;
  contentReferences?: AgentInputComposerContentReference[];
  onContentReferenceSelect?: (reference: AgentInputComposerContentReference) => void;
  onContentReferenceRemove?: (reference: AgentInputComposerContentReference) => void;
  onContentReferenceItemChange?: (
    reference: AgentInputComposerContentReference,
    itemId: string,
    text: string
  ) => void;
  onContentReferenceItemCommit?: (
    reference: AgentInputComposerContentReference,
    itemId: string,
    text: string
  ) => void;
  onContentReferenceItemRemove?: (
    reference: AgentInputComposerContentReference,
    itemId: string
  ) => void;
  /** 上滑免提面板中的「会议模式」入口；未提供时隐藏该按钮 */
  onMeetingMode?: () => void;
  /** Another capture owns the microphone; keep the entry visible with a reason. */
  voiceDisabledReason?: string;
  collaborationMode?: AgentInputComposerCollaborationMode;
  runtimeModes?: RuntimeModeControl;
  taskMode?: TaskModeSelection;
  onCollaborationModeChange?: (mode: AgentInputComposerCollaborationMode) => void;
  permission?: AgentInputComposerPermissionMode;
  /** The current run is persisting a permission change. */
  permissionPending?: boolean;
  onPermissionChange?: (permission: AgentInputComposerPermissionMode) => void;
  onOpenPermissionDocs?: () => void;
  models?: readonly AgentInputComposerModelSource[];
  modelProviders?: readonly AgentInputComposerProviderSource[];
  modelProvidersError?: string;
  onModelProvidersReload?: () => void;
  onModelProviderSelect?: (providerId: string) => void;
  modelsLoading?: boolean;
  modelsError?: string;
  /** The directory loaded, but the current selection cannot run. */
  modelUnavailableReason?: string;
  /** Let a parent handle submission when the model catalog requires an action such as login. */
  allowSubmitWithModelError?: boolean;
  onModelsReload?: () => void;
  onModelsConfigure?: () => void;
  modelId?: string;
  defaultModelLabel?: string;
  defaultModelId?: string;
  /** Display a model owned by an enclosing editor without offering per-turn overrides. */
  modelReadOnly?: boolean;
  onModelChange?: (modelId: string) => void;
  thinking?: AgentInputComposerThinkingMode;
  onThinkingChange?: (thinking: AgentInputComposerThinkingMode) => void;
  speed?: AgentInputComposerSpeedMode;
  onSpeedChange?: (speed: AgentInputComposerSpeedMode) => void;
  modelParameters?: Readonly<Record<string, ModelParameterValue>>;
  onModelParameterChange?: (id: string, value: ModelParameterValue) => void;
  execution?: AgentInputComposerExecution;
  /** Keep the collaboration composer on one send/interrupt control. */
  actionLayout?: 'full' | 'single';
  submitLabel?: string;
  submitPending?: boolean;
  submitDisabled?: boolean;
}

export function AgentInputComposer({
  selectedCommand,
  actionLayout = 'full',
  agents = [],
  agentsLoading = false,
  ariaLabel = '消息输入区',
  attachedTop,
  contextControls,
  attachments = [],
  className,
  pluginControl,
  leadingChrome,
  inputContext,
  headerActions,
  headerActionsAlign = 'end',
  usageMeter,
  connection,
  collaborationMode = 'adaptive',
  runtimeModes,
  commands: suppliedCommands = [],
  extensionActions = [],
  capabilities = [],
  contentReferences = [],
  density = 'comfortable',
  execution,
  features,
  inputAriaLabel = '消息输入',
  inputDisabled = false,
  inputRef,
  interactionContent,
  meetingPreparation,
  messageReferences = [],
  modelId = 'auto',
  defaultModelLabel = '跟随默认模型',
  defaultModelId,
  modelReadOnly = false,
  models = [],
  modelProviders: suppliedModelProviders = [],
  modelProvidersError,
  onModelProvidersReload,
  onModelProviderSelect,
  modelsLoading = false,
  modelsError,
  modelUnavailableReason,
  allowSubmitWithModelError = false,
  onModelsReload,
  onModelsConfigure,
  modelParameters = {},
  onModelParameterChange = () => undefined,
  onAttachmentPreview,
  onAttachmentRemove,
  onContentReferenceItemChange,
  onContentReferenceItemCommit,
  onContentReferenceItemRemove,
  onContentReferenceRemove,
  onContentReferenceSelect,
  onFilesSelected,
  onMessageReferenceRemove,
  onMeetingMode,
  voiceDisabledReason,
  onCollaborationModeChange = () => undefined,
  onModelChange = () => undefined,
  onOpenPermissionDocs,
  onPermissionChange = () => undefined,
  permissionPending = false,
  taskMode,
  onSelectedParticipantsChange,
  onSuggestionSelect,
  onSpeedChange = () => undefined,
  onSubmit: submitMessage,
  onThinkingChange = () => undefined,
  onValueChange,
  permission = 'on_demand',
  placeholder = '描述你想完成的目标，可用 @ 指定智能体、输入 / 使用快捷指令，或输入 + 添加文件…',
  selectedParticipants = [],
  speed = 'balanced',
  suggestions = [],
  submitLabel = '发送消息',
  submitDisabled,
  submitPending = false,
  surfaceClassName,
  settingsPlacement = 'end',
  thinking = 'standard',
  value
}: AgentInputComposerProps) {
  const enabled = { ...defaultFeatures, ...features };
  const mobile = useCompactViewport();
  const [mobileOptionsOpen, setMobileOptionsOpen] = useState(false);
  useEffect(() => {
    setMobileOptionsOpen(false);
  }, [mobile]);
  const visibleRuntimeMode =
    runtimeModes?.selected?.id !== runtimeModes?.catalog?.defaultId
      ? runtimeModes?.selected
      : undefined;
  const ownInputRef = useRef<HTMLTextAreaElement>(null);
  const composerInputRef = inputRef ?? ownInputRef;
  const fileInputRef = useRef<HTMLInputElement>(null);
  const paletteRef = useRef<HTMLDivElement>(null);
  const plusTriggerRef = useRef<HTMLButtonElement>(null);
  const caretRef = useRef(0);
  const fileDragDepthRef = useRef(0);
  const [fileDropActive, setFileDropActive] = useState(false);
  const [plusCascadeKey, setPlusCascadeKey] = useState<PlusCascadeKey | null>(null);
  const [plusMenuOpen, setPlusMenuOpen] = useState(false);
  const [permissionOpen, setPermissionOpen] = useState(false);
  const [pluginMenuOpen, setPluginMenuOpen] = useState(false);
  const [fullAccessConfirmOpen, setFullAccessConfirmOpen] = useState(false);
  const [modelMenuOpen, setModelMenuOpen] = useState(false);
  const commands: readonly AgentInputComposerCommand[] = [
    ...suppliedCommands.filter((command) => command.id !== 'permission'),
    ...(enabled.permission
      ? [
          {
            id: 'permission',
            command: '/permission',
            name: '权限',
            description: '切换操作批准方式',
            icon: ShieldCheck,
            disabled: inputDisabled || permissionPending,
            onExecute: () => {
              if (mobile) setMobileOptionsOpen(true);
              setPermissionOpen(true);
            }
          }
        ]
      : [])
  ];
  const localCommand = commands.find(
    (command) =>
      command.onExecute && value.trim() === (command.command ?? composerCommandToken(command.id))
  );
  function onSubmit() {
    if (localCommand) {
      selectComposerCommand(localCommand);
      return;
    }
    return submitMessage();
  }

  const foreground = useDesktopWindow()?.foreground;
  useEffect(() => {
    if (foreground === false) {
      setModelMenuOpen(false);
      setPluginMenuOpen(false);
      setPermissionOpen(false);
      setMobileOptionsOpen(false);
    }
  }, [foreground]);
  const [modelMenuView, setModelMenuView] = useState<ModelMenuView>('root');
  const [activeParameterId, setActiveParameterId] = useState<string>();
  const [modelProviderKey, setModelProviderKey] = useState<string>();
  const [modelSearch, setModelSearch] = useState('');
  const [expandedContentReferenceId, setExpandedContentReferenceId] = useState<string>();
  const draftIdRef = useRef(0);
  const [draftQueue, setDraftQueue] = useState<AgentInputComposerDraftItem[]>([]);
  const [dispatchingDraftId, setDispatchingDraftId] = useState<string>();
  const [openDraftActionId, setOpenDraftActionId] = useState<string>();
  const voiceBaseValueRef = useRef('');
  const [voiceHelpOpen, setVoiceHelpOpen] = useState(false);
  const [agentHelpOpen, setAgentHelpOpen] = useState(false);
  const handleVoiceTranscript = useCallback(
    (committed: string, interim: string) => {
      const suffix = `${committed}${interim}`.trim();
      const nextValue = suffix
        ? `${voiceBaseValueRef.current}${suffix}`
        : voiceBaseValueRef.current;
      onValueChange(nextValue);
    },
    [onValueChange]
  );
  const browserVoice = useSpeechInput({ onTranscriptChange: handleVoiceTranscript });
  const streamVoice = useStreamingSpeechInput({ onTranscriptChange: handleVoiceTranscript });
  const [voiceMode, setVoiceMode] = useState<AsrPreferenceMode>('browser');
  const asrAvailable = useHostFeature('asr');
  const desktopHost = Boolean(readHostBridge());
  const [voiceHoldActive, setVoiceHoldActive] = useState(false);
  const [voiceHoldLocked, setVoiceHoldLocked] = useState(false);
  const [voiceMenuOpen, setVoiceMenuOpen] = useState(false);
  const voice = voiceMode === 'stream' ? streamVoice : browserVoice;
  const voiceUnsupportedReason =
    desktopHost && !asrAvailable
      ? 'local'
      : desktopHost && voiceMode === 'browser'
        ? 'desktop'
        : !voice.supported
          ? typeof window !== 'undefined' && !window.isSecureContext
            ? 'insecure'
            : 'browser'
          : undefined;
  useEffect(() => {
    if (!enabled.voice || !asrAvailable) return;
    let cancelled = false;
    const refresh = () => {
      void fetchAsrPreference()
        .then((preference) => {
          if (!cancelled) setVoiceMode(preference.mode);
        })
        .catch(() => undefined);
    };
    refresh();
    window.addEventListener(ASR_PREFERENCE_CHANGED, refresh);
    return () => {
      cancelled = true;
      window.removeEventListener(ASR_PREFERENCE_CHANGED, refresh);
    };
  }, [enabled.voice, asrAvailable]);

  const [voiceErrorOpen, setVoiceErrorOpen] = useState(false);
  const voiceErrorShownRef = useRef<string | undefined>(undefined);
  useEffect(() => {
    if (!voice.error) {
      voiceErrorShownRef.current = undefined;
      return;
    }
    if (voiceErrorShownRef.current === voice.error) return;
    voiceErrorShownRef.current = voice.error;
    setVoiceErrorOpen(true);
  }, [voice.error]);
  useEffect(() => {
    if (
      expandedContentReferenceId &&
      !contentReferences.some((reference) => reference.id === expandedContentReferenceId)
    ) {
      setExpandedContentReferenceId(undefined);
    }
  }, [contentReferences, expandedContentReferenceId]);
  useEffect(() => {
    setDraftQueue([]);
    setDispatchingDraftId(undefined);
    setOpenDraftActionId(undefined);
  }, [execution?.append?.queueKey]);

  // —— 长按说话 / 长按上滑免提 ——
  const voiceHoldRef = useRef<{
    pointerId: number;
    startY: number;
    startedAt: number;
    locked: boolean;
  } | null>(null);
  const suppressVoiceClickRef = useRef(false);
  const voiceCancelValueRef = useRef('');

  const beginVoiceHold = () => {
    if (voiceUnsupportedReason) {
      setVoiceHelpOpen(true);
      return;
    }
    voiceCancelValueRef.current = value;
    const base = value.trimEnd();
    voiceBaseValueRef.current = base ? `${base} ` : '';
    voice.clearError();
    voice.startListening();
  };

  const finishVoiceHold = useCallback(() => {
    voice.stopListening();
    setVoiceHoldLocked(false);
  }, [voice.stopListening]);

  const cancelVoiceHold = useCallback(() => {
    voice.stopListening();
    onValueChange(voiceCancelValueRef.current);
    setVoiceHoldLocked(false);
  }, [onValueChange, voice.stopListening]);

  const enterMeetingMode = useCallback(() => {
    voice.stopListening();
    setVoiceHoldActive(false);
    setVoiceHoldLocked(false);
    onMeetingMode?.();
  }, [onMeetingMode, voice.stopListening]);

  const handleVoicePointerDown = (event: ReactPointerEvent<HTMLButtonElement>) => {
    if (inputDisabled || !event.isPrimary) return;
    // Pointer capture or a rerender can suppress the previous native click.
    // Its one-gesture suppression must not swallow this gesture's stop action.
    suppressVoiceClickRef.current = false;
    if (voiceUnsupportedReason) {
      setVoiceHelpOpen(true);
      return;
    }
    if (voiceHoldLocked) return;
    if (voice.status === 'listening') return;
    event.currentTarget.setPointerCapture?.(event.pointerId);
    voiceHoldRef.current = {
      pointerId: event.pointerId,
      startY: event.clientY,
      startedAt: Date.now(),
      locked: false
    };
    setVoiceHoldActive(true);
    beginVoiceHold();
  };

  const handleVoicePointerMove = (event: ReactPointerEvent<HTMLButtonElement>) => {
    const hold = voiceHoldRef.current;
    if (!hold || hold.locked) return;
    if (hold.startY - event.clientY > 56) {
      hold.locked = true;
      setVoiceHoldLocked(true);
      setVoiceHoldActive(false);
    }
  };

  const releaseVoiceHold = (event: ReactPointerEvent<HTMLButtonElement>) => {
    const hold = voiceHoldRef.current;
    if (!hold || event.pointerId !== hold.pointerId) return;
    voiceHoldRef.current = null;
    setVoiceHoldActive(false);
    if (hold.locked) {
      // 免提模式：松开不结束，由面板按钮收尾
      suppressVoiceClickRef.current = true;
      return;
    }
    suppressVoiceClickRef.current = true;
    if (Date.now() - hold.startedAt < 300) {
      // A tap keeps the capture started by pointerdown. Stopping and then
      // immediately restarting here races the asynchronous stream handshake.
      return;
    }
    // 长按松开：结束识别并提交文本
    voice.stopListening();
  };

  const toggleVoiceInput = useCallback(() => {
    if (voiceHoldLocked) {
      finishVoiceHold();
      return;
    }
    if (suppressVoiceClickRef.current) {
      suppressVoiceClickRef.current = false;
      return;
    }
    if (voiceUnsupportedReason) {
      setVoiceHelpOpen(true);
      return;
    }
    if (voice.status === 'listening') {
      voice.stopListening();
      return;
    }
    const base = value.trimEnd();
    voiceBaseValueRef.current = base ? `${base} ` : '';
    voice.clearError();
    voice.toggleListening();
  }, [
    voiceUnsupportedReason,
    finishVoiceHold,
    value,
    voice.clearError,
    voice.status,
    voice.stopListening,
    voice.toggleListening,
    voiceHoldLocked
  ]);

  const modelOptions = useMemo<AgentInputComposerModelOption[]>(
    () => [
      {
        value: 'auto',
        label: defaultModelLabel,
        providerName: '系统',
        logoCandidates: [],
        searchText: '自动选择 系统 auto',
        system: true
      },
      ...models.map((model) => {
        const providerName = model.providerName || model.modelVendor || '未知供应商';
        // Older connected catalogs expose only the connection ID here. Keep
        // their named providers separate; this key is UI grouping, never a resource ID.
        const providerKey = model.modelId.startsWith('connected/')
          ? JSON.stringify([model.providerId ?? model.providerKey, providerName])
          : model.providerId || model.providerKey || providerName;
        const logoCandidates = [
          model.displayName,
          model.modelId,
          model.upstreamModelId,
          model.modelVendor,
          model.providerName,
          model.providerId,
          model.providerKey,
          model.providerKind,
          model.baseUrl
        ].filter((candidate): candidate is string => Boolean(candidate));
        const label = model.displayName || model.modelId;
        return {
          value: model.modelCatalogId || model.modelId,
          label,
          providerName,
          providerKey,
          unavailableReason: model.unavailableReason,
          personalDirect: model.personalDirect,
          enterpriseProvided: model.enterpriseProvided,
          logoCandidates,
          searchText: [label, model.modelId, model.upstreamModelId, providerName]
            .filter(Boolean)
            .join(' ')
            .toLocaleLowerCase()
        };
      })
    ],
    [models, defaultModelLabel]
  );
  const modelProviders = useMemo<AgentInputComposerModelProvider[]>(() => {
    const grouped = new Map<string, AgentInputComposerModelProvider>();
    suppliedModelProviders.forEach((provider) => {
      grouped.set(provider.id, {
        ...provider,
        key: provider.id,
        logoCandidates: [provider.providerKey || '', provider.name],
        models: []
      });
    });
    modelOptions.forEach((option) => {
      if (option.system || !option.providerKey) return;
      const current = grouped.get(option.providerKey);
      if (current) {
        current.models.push(option);
        return;
      }
      grouped.set(option.providerKey, {
        key: option.providerKey,
        name: option.providerName,
        logoCandidates: option.logoCandidates,
        models: [option]
      });
    });
    return [...grouped.values()].sort((left, right) =>
      left.name.localeCompare(right.name, 'zh-CN')
    );
  }, [modelOptions, suppliedModelProviders]);
  const selectedModelOption = modelOptions.find((option) => option.value === modelId);
  const effectiveModelId = modelId === 'auto' ? (defaultModelId ?? modelId) : modelId;
  const personalModelReference = /^personal\/([^/]+)\/(.+)$/.exec(effectiveModelId);
  const personalProviderId = personalModelReference?.[1];
  const restoredProviderRequests = useRef(new Set<string>());
  const personalProviderAvailable = suppliedModelProviders.some(
    (provider) => provider.id === personalProviderId
  );
  useEffect(() => {
    if (
      !personalProviderId ||
      !personalProviderAvailable ||
      models.some((model) => (model.modelCatalogId || model.modelId) === effectiveModelId) ||
      !onModelProviderSelect ||
      restoredProviderRequests.current.has(effectiveModelId)
    )
      return;
    restoredProviderRequests.current.add(effectiveModelId);
    onModelProviderSelect(personalProviderId);
  }, [
    effectiveModelId,
    models,
    personalProviderId,
    personalProviderAvailable,
    selectedModelOption,
    onModelProviderSelect
  ]);
  const selectedModel =
    selectedModelOption?.label ??
    (modelId === 'auto' ? '自动选择' : (personalModelReference?.[2] ?? modelId));
  const selectedModelSource = models.find(
    (model) => (model.modelCatalogId || model.modelId) === effectiveModelId
  );
  const parameterProfile = resolveModelParameterProfile(
    selectedModelSource?.protocolCapabilities,
    selectedModelSource?.nativeProtocols
  );
  const parameterControls = parameterProfile?.controls ?? [];
  const activeParameter = parameterControls.find((control) => control.id === activeParameterId);

  function parameterValue(control: ModelParameterControl): ModelParameterValue | undefined {
    const configured = modelParameters[control.id];
    if (configured !== undefined) return configured;
    if (control.default !== undefined) return control.default;
    if (control.id === 'reasoning.effort') return thinking === 'standard' ? 'medium' : thinking;
    if (control.id === 'execution.speed') return speed;
    return undefined;
  }

  function selectParameter(control: ModelParameterControl, value: ModelParameterValue) {
    onModelParameterChange(control.id, value);
    if (
      control.id === 'reasoning.effort' &&
      (value === 'low' || value === 'medium' || value === 'standard' || value === 'high')
    ) {
      onThinkingChange(value === 'medium' ? 'standard' : value);
    }
    if (
      control.id === 'execution.speed' &&
      (value === 'fast' || value === 'balanced' || value === 'stable')
    ) {
      onSpeedChange(value);
    }
  }
  const primaryParameterControl = modelReadOnly ? undefined : parameterControls[0];
  const primaryParameterValue = primaryParameterControl
    ? parameterValue(primaryParameterControl)
    : undefined;
  const primaryParameterSummary = primaryParameterControl
    ? (primaryParameterControl.options?.find(
        (candidate) => candidate.value === String(primaryParameterValue)
      )?.label ?? (primaryParameterValue === undefined ? undefined : String(primaryParameterValue)))
    : undefined;
  const activeModelProvider =
    modelProviders.find((provider) => provider.key === modelProviderKey) ?? modelProviders[0];
  const normalizedModelSearch = modelSearch.trim().toLocaleLowerCase();
  const filteredProviderModels = normalizedModelSearch
    ? modelOptions.filter(
        (option) => !option.system && option.searchText.includes(normalizedModelSearch)
      )
    : (activeModelProvider?.models ?? []);

  const detectedComposerTrigger =
    enabled.extensions && !plusMenuOpen
      ? findComposerTrigger(value, caretRef.current || value.length, commands)
      : undefined;
  const composerTrigger =
    detectedComposerTrigger?.kind === 'plus' ? undefined : detectedComposerTrigger;
  const composerPaletteKind = plusMenuOpen && enabled.extensions ? 'plus' : composerTrigger?.kind;
  const normalizedTriggerQuery = composerTrigger?.query.trim().toLocaleLowerCase() ?? '';
  const plusCascadeOpen = composerPaletteKind === 'plus' && !normalizedTriggerQuery;
  useComposerOverlayPosition(paletteRef, Boolean(composerPaletteKind));
  const mentionSuggestions = enabled.agents
    ? agents.filter((agent) =>
        matchesComposerQuery(
          normalizedTriggerQuery,
          agent.name,
          agent.description,
          ...(agent.aliases ?? [])
        )
      )
    : [];
  // Restored/pasted leading mentions must carry a real catalog identity too.
  // Prefer the longest complete name; duplicate names require an explicit pick.
  const leadingMatches = enabled.agents
    ? agents.flatMap((agent) => {
        const lengths = [agent.name, ...(agent.aliases ?? [])]
          .filter(
            (name) =>
              composerTokenIndex(
                value.trimStart().toLocaleLowerCase(),
                composerAgentToken(name).toLocaleLowerCase()
              ) === 0
          )
          .map((name) => name.trim().length);
        return lengths.length ? [{ agent, length: Math.max(...lengths) }] : [];
      })
    : [];
  const longestMention = Math.max(0, ...leadingMatches.map((match) => match.length));
  const leadingMentionAgents = leadingMatches
    .filter((match) => match.length === longestMention)
    .map((match) => match.agent);
  const unresolvedAgentMention = Boolean(
    onSelectedParticipantsChange &&
    leadingMentionAgents.length &&
    !leadingMentionAgents.some((agent) =>
      selectedParticipants.some((item) => item.kind === 'agent' && item.id === agent.id)
    )
  );
  const loadingAgentMention = Boolean(
    enabled.agents &&
    agentsLoading &&
    onSelectedParticipantsChange &&
    !selectedParticipants.length &&
    /^@\S/u.test(value.trimStart())
  );
  useEffect(() => {
    if (!unresolvedAgentMention || leadingMentionAgents.length !== 1 || selectedParticipants.length)
      return;
    const agent = leadingMentionAgents[0]!;
    if (agent.disabled) return;
    onSelectedParticipantsChange?.([
      ...selectedParticipants,
      { id: agent.id, kind: 'agent', name: agent.name, description: agent.description }
    ]);
  }, [
    unresolvedAgentMention,
    leadingMentionAgents,
    onSelectedParticipantsChange,
    selectedParticipants
  ]);
  const fileOptionVisible =
    enabled.files &&
    Boolean(onFilesSelected) &&
    matchesComposerQuery(normalizedTriggerQuery, '文件', '文件夹', '上传', '附件');
  const orchestrationModeSuggestions = (
    runtimeModes || !enabled.runtimeModes ? [] : collaborationModeOptions
  ).filter((option) =>
    matchesComposerQuery(
      normalizedTriggerQuery,
      '模式',
      '执行机制',
      collaborationModeLabels[option],
      collaborationModeDescriptions[option]
    )
  );
  const skillCommandSuggestions = enabled.quickCommands
    ? composerQuickCommands.filter((command) =>
        matchesComposerQuery(normalizedTriggerQuery, command.name, command.description, '技能')
      )
    : [];
  const commandSuggestions = commands.filter((command) =>
    matchesComposerQuery(
      normalizedTriggerQuery,
      command.id,
      command.command,
      command.nameZh,
      command.nameEn,
      command.name,
      command.description,
      '指令'
    )
  );
  const selectedCapabilities = capabilities.flatMap((group) => {
    const chips = new Map<
      string,
      {
        group: AgentInputComposerCapabilityGroup;
        item: AgentInputComposerCapabilityItem;
        members: AgentInputComposerCapabilityItem[];
      }
    >();
    for (const item of group.items.filter((entry) => entry.selected)) {
      const key = item.selectionGroup ? `group:${item.selectionGroup.id}` : `item:${item.id}`;
      const existing = chips.get(key);
      if (existing) {
        existing.members.push(item);
        existing.item.description = existing.members.map((member) => member.name).join('、');
        existing.item.warning ||= item.warning;
      } else {
        chips.set(key, {
          group,
          members: [item],
          item: item.selectionGroup
            ? { ...item, id: key, name: item.selectionGroup.name, description: item.name }
            : item
        });
      }
    }
    return [...chips.values()];
  });
  const inlineSkills = selectedCapabilities.filter(({ group }) => group.id === 'skill');
  const chromeCapabilities = selectedCapabilities.filter(({ group }) => group.id !== 'skill');
  const skillTokens = inlineSkills.map(({ item }) => composerSkillToken(item.name));
  const agentTokens = selectedParticipants.map((item) => composerAgentToken(item.name));
  const inlineTokens = [...skillTokens, ...agentTokens];
  const inlineSelectionKey = JSON.stringify([
    inlineSkills.map(({ item }) => [item.id, item.name]),
    selectedParticipants.map((item) => [item.kind, item.id, item.name])
  ]);
  const previousInlineTokens = useRef<string[]>([]);
  useEffect(() => {
    let next = value;
    for (const token of previousInlineTokens.current) {
      if (!inlineTokens.includes(token)) next = removeComposerToken(next, token);
    }
    const missing = inlineTokens.filter((token) => composerTokenIndex(next, token) < 0);
    if (missing.length) next = insertComposerToken(next, caretRef.current, missing.join(' ')).value;
    previousInlineTokens.current = inlineTokens;
    if (next !== value) onValueChange(next);
    // External drafts and prefills must retain selected tags. Text edits remove
    // their selection in onValueChange before this reconciliation runs.
  }, [inlineSelectionKey, value]);
  const capabilitiesRef = useRef(capabilities);
  const pluginCapability = capabilities.find(
    (group) => group.id === pluginControl?.capabilityGroupId
  );
  capabilitiesRef.current = capabilities;
  const browsingCapabilities = composerPaletteKind === 'slash' || composerPaletteKind === 'plus';
  useEffect(() => {
    if (browsingCapabilities) for (const group of capabilitiesRef.current) group.onOpen?.();
  }, [browsingCapabilities]);

  function pickCapability(
    group: AgentInputComposerCapabilityGroup,
    item: AgentInputComposerCapabilityItem,
    closePalette: boolean
  ) {
    if (!capabilityPickable(group, item)) return;
    group.onToggle(item, !item.selected);
    if (group.id === 'skill') {
      const token = composerSkillToken(item.name);
      if (!item.selected) applyComposerToken(token);
      else onValueChange(removeComposerToken(value, token));
    } else if (closePalette) dismissComposerTrigger();
  }

  /** Enter inside an open palette picks its first match, as typing a name implies. */
  function selectFirstPaletteMatch() {
    if (!normalizedTriggerQuery) return;
    if (composerPaletteKind === 'mention') {
      const agent = mentionSuggestions[0];
      if (agent) selectMention(agent);
      return;
    }
    if (composerPaletteKind !== 'slash') return;
    for (const group of capabilities) {
      const item = group.items.find(
        (candidate) =>
          capabilityPickable(group, candidate) &&
          matchesComposerQuery(
            normalizedTriggerQuery,
            candidate.name,
            candidate.description,
            candidate.group
          )
      );
      if (item) {
        pickCapability(group, item, true);
        return;
      }
    }
    const command = commandSuggestions.find((entry) => !entry.disabled && !entry.pending);
    if (command) {
      selectComposerCommand(command);
      return;
    }
    if (skillCommandSuggestions[0]) selectQuickCommand(skillCommandSuggestions[0]);
  }

  function rememberComposerCaret() {
    const input = composerInputRef.current;
    if (!input) return;
    caretRef.current = input.selectionStart ?? value.length;
  }

  function focusComposerAt(nextValue: string, caret: number) {
    caretRef.current = caret;
    window.setTimeout(() => {
      const input = composerInputRef.current;
      if (!input) return;
      input.focus();
      input.setSelectionRange(caret, caret);
      caretRef.current = caret;
    }, 0);
  }

  function applyComposerToken(token: string) {
    const live = composerInputRef.current?.selectionStart;
    const caret = typeof live === 'number' ? live : caretRef.current || value.length;
    const trigger = plusMenuOpen
      ? undefined
      : findComposerTrigger(value, caretRef.current || caret || value.length, commands);
    const next = insertComposerToken(value, caret, token, trigger);
    caretRef.current = next.caret;
    onValueChange(next.value);
    setPlusMenuOpen(false);
    focusComposerAt(next.value, next.caret);
  }

  const dismissComposerTrigger = useCallback(() => {
    if (plusMenuOpen) {
      setPlusMenuOpen(false);
      return;
    }
    if (!composerTrigger) return;
    const nextValue = `${value.slice(0, composerTrigger.start)}${value.slice(composerTrigger.end)}`;
    caretRef.current = composerTrigger.start;
    onValueChange(nextValue);
    window.setTimeout(() => {
      const input = composerInputRef.current;
      if (!input) return;
      input.focus();
      input.setSelectionRange(composerTrigger.start, composerTrigger.start);
      caretRef.current = composerTrigger.start;
    }, 0);
  }, [composerInputRef, composerTrigger, onValueChange, value, plusMenuOpen]);

  useEffect(() => {
    if (composerPaletteKind !== 'plus' || normalizedTriggerQuery) {
      setPlusCascadeKey(null);
    }
  }, [composerPaletteKind, normalizedTriggerQuery]);

  useEffect(() => {
    if (!composerPaletteKind) return;
    function onPointerDown(event: globalThis.PointerEvent) {
      const target = event.target;
      if (!(target instanceof Node)) return;
      if (paletteRef.current?.contains(target)) return;
      if (!plusMenuOpen && composerInputRef.current?.contains(target)) return;
      if (plusTriggerRef.current?.contains(target)) return;
      dismissComposerTrigger();
    }
    function onKeyDown(event: globalThis.KeyboardEvent) {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      dismissComposerTrigger();
      if (plusMenuOpen) plusTriggerRef.current?.focus();
    }
    document.addEventListener('pointerdown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [composerInputRef, composerPaletteKind, plusMenuOpen, dismissComposerTrigger]);

  useEffect(() => {
    if (plusMenuOpen)
      paletteRef.current?.querySelector<HTMLButtonElement>('button:not(:disabled)')?.focus();
  }, [plusMenuOpen]);

  function activatePlusTrigger() {
    if (plusMenuOpen) {
      setPlusMenuOpen(false);
      return;
    }
    rememberComposerCaret();
    setPlusCascadeKey(null);
    setPlusMenuOpen(true);
  }

  function handleAttachmentSelect() {
    dismissComposerTrigger();
    fileInputRef.current?.click();
  }

  function acceptComposerFiles(files: File[]) {
    if (!enabled.files || !onFilesSelected || files.length === 0) return;
    void Promise.resolve(onFilesSelected(files));
  }

  function handleComposerPaste(event: ClipboardEvent<HTMLElement>) {
    if (event.target instanceof HTMLInputElement && event.target.type === 'search') return;
    if (!enabled.files || !onFilesSelected) return;
    const files = filesFromClipboard(
      event.clipboardData,
      attachments.map((item) => item.name)
    );
    if (!files.length) return;
    event.preventDefault();
    acceptComposerFiles(files);
  }

  function handleComposerDragEnter(event: DragEvent<HTMLElement>) {
    if (!enabled.files || !onFilesSelected || !dataTransferHasFiles(event.dataTransfer)) return;
    event.preventDefault();
    fileDragDepthRef.current += 1;
    setFileDropActive(true);
  }

  function handleComposerDragOver(event: DragEvent<HTMLElement>) {
    if (!enabled.files || !onFilesSelected || !dataTransferHasFiles(event.dataTransfer)) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = 'copy';
  }

  function handleComposerDragLeave(event: DragEvent<HTMLElement>) {
    if (!fileDropActive) return;
    event.preventDefault();
    fileDragDepthRef.current = Math.max(0, fileDragDepthRef.current - 1);
    if (fileDragDepthRef.current === 0) setFileDropActive(false);
  }

  function handleComposerDrop(event: DragEvent<HTMLElement>) {
    if (!enabled.files || !onFilesSelected) return;
    const files = filesFromDataTransfer(event.dataTransfer);
    if (!files.length) return;
    event.preventDefault();
    fileDragDepthRef.current = 0;
    setFileDropActive(false);
    acceptComposerFiles(files);
  }

  function selectMention(agent: AgentInputComposerAgent) {
    if (agent.disabled) {
      agent.onUnavailable?.();
      return;
    }
    applyComposerToken(composerAgentToken(agent.name));
    if (!selectedParticipants.some((item) => item.kind === 'agent' && item.id === agent.id)) {
      onSelectedParticipantsChange?.([
        ...selectedParticipants,
        { id: agent.id, kind: 'agent', name: agent.name, description: agent.description }
      ]);
    }
  }

  function selectQuickCommand(command: (typeof composerQuickCommands)[number]) {
    applyComposerToken(composerSkillToken(command.name));
  }

  function selectCollaborationMode(mode: AgentInputComposerCollaborationMode) {
    onCollaborationModeChange(mode);
    applyComposerToken(composerModeToken(mode));
  }

  function closeRuntimeModeMenu() {
    dismissComposerTrigger();
    setPlusCascadeKey(null);
    if (plusMenuOpen) plusTriggerRef.current?.focus();
  }

  function selectComposerCommand(command: AgentInputComposerCommand) {
    if (command.disabled || command.pending || inputDisabled) return;
    if (command.onExecute) {
      if (!plusMenuOpen) {
        if (value.trim() === (command.command ?? composerCommandToken(command.id))) {
          onValueChange('');
        } else if (composerTrigger) {
          onValueChange(value.slice(0, composerTrigger.start) + value.slice(composerTrigger.end));
        }
      }
      setPlusMenuOpen(false);
      setPlusCascadeKey(null);
      command.onExecute();
      return;
    }
    if (command.placement === 'leading') {
      let remaining = (
        composerTrigger
          ? value.slice(0, composerTrigger.start) + value.slice(composerTrigger.end)
          : value
      ).trimStart();
      for (const previous of commands.filter((entry) => entry.placement === 'leading')) {
        const token = composerCommandToken(previous.id);
        if (
          remaining === token ||
          remaining.startsWith(`${token} `) ||
          remaining.startsWith(`${token}\n`)
        ) {
          remaining = remaining.slice(token.length).trimStart();
          break;
        }
      }
      const next = `${command.command ?? composerCommandToken(command.id)} ${remaining}`;
      onValueChange(next);
      setPlusMenuOpen(false);
      focusComposerAt(next, next.length);
      setPlusCascadeKey(null);
      return;
    }
    applyComposerToken(command.command ?? composerCommandToken(command.id));
  }

  function handleComposerKeyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (selectedCommand && !value && event.key === 'Backspace' && !event.nativeEvent.isComposing) {
      event.preventDefault();
      selectedCommand.onRemove();
      return;
    }
    if (!event.nativeEvent.isComposing && (event.key === 'Backspace' || event.key === 'Delete')) {
      const { selectionStart, selectionEnd } = event.currentTarget;
      for (const token of inlineTokens) {
        const start = composerTokenIndex(value, token);
        const end = start + token.length;
        if (start < 0) continue;
        if (
          selectionStart === selectionEnd &&
          ((event.key === 'Backspace' && selectionStart > start && selectionStart <= end) ||
            (event.key === 'Delete' && selectionStart >= start && selectionStart < end))
        ) {
          event.preventDefault();
          removeDeletedInlineSelections(value.slice(0, start) + value.slice(end));
          const next = value.slice(0, start) + value.slice(end);
          onValueChange(next);
          focusComposerAt(next, start);
          return;
        }
      }
    }

    if (composerTrigger && event.key === 'Escape') {
      event.preventDefault();
      const nextValue = `${value.slice(0, composerTrigger.start)}${value.slice(composerTrigger.end)}`;
      onValueChange(nextValue);
      return;
    }
    if (composerTrigger && event.key === 'Enter') {
      if (event.nativeEvent.isComposing) return;
      event.preventDefault();
      selectFirstPaletteMatch();
      return;
    }
    if (event.key !== 'Enter' || event.shiftKey || event.nativeEvent.isComposing) return;
    if (localCommand) {
      event.preventDefault();
      selectComposerCommand(localCommand);
      return;
    }
    if (execution?.busy && actionLayout !== 'single') {
      if (canStageComposerDraft()) {
        event.preventDefault();
        stageComposerDraft();
      }
      return;
    }
    if (normalSubmitDisabled) {
      return;
    }
    event.preventDefault();
    void onSubmit();
  }

  function removeDeletedInlineSelections(next: string) {
    const removed = (token: string) =>
      composerTokenIndex(value, token) >= 0 && composerTokenIndex(next, token) < 0;
    for (const { group, item, members } of inlineSkills) {
      if (removed(composerSkillToken(item.name)))
        members.forEach((member) => group.onToggle(member, false));
    }
    const participants = selectedParticipants.filter(
      (item) => !removed(composerAgentToken(item.name))
    );
    if (participants.length !== selectedParticipants.length)
      onSelectedParticipantsChange?.(participants);
  }

  function requestFullAccess() {
    setPermissionOpen(false);
    setFullAccessConfirmOpen(true);
  }

  function closeFullAccessConfirmation() {
    setFullAccessConfirmOpen(false);
  }

  function enableFullAccess() {
    onPermissionChange('full_access');
    closeFullAccessConfirmation();
  }

  function toggleModelCascade() {
    if (modelMenuView === 'model') {
      setModelMenuView('root');
      setModelSearch('');
      return;
    }
    const selectedOption = modelOptions.find((option) => option.value === modelId);
    const providerKey = selectedOption?.providerKey ?? personalProviderId ?? modelProviders[0]?.key;
    setModelProviderKey(providerKey);
    onModelProvidersReload?.();
    if (providerKey) onModelProviderSelect?.(providerKey);
    setModelSearch('');
    setModelMenuView('model');
  }

  function selectModelOption(option: AgentInputComposerModelOption) {
    if (option.unavailableReason) return;
    onModelChange(option.value);
    setModelMenuView('root');
    setModelSearch('');
  }

  const hasComposerContent = Boolean(
    selectedCommand ||
    value.trim() ||
    attachments.length ||
    contentReferences.length ||
    messageReferences.length
  );
  // Admission retains the submitted draft until the server accepts it. That
  // retained content must not hide cancellation while the request is pending.
  const interruptAction = Boolean(execution?.busy && (submitPending || !hasComposerContent));
  const unavailableSelectedAgent = agents.find(
    (agent) => agent.disabled && selectedParticipants.some((item) => item.id === agent.id)
  );
  const normalSubmitDisabled = localCommand
    ? Boolean(inputDisabled || submitPending || localCommand.disabled || localCommand.pending)
    : Boolean(
        unavailableSelectedAgent ||
        loadingAgentMention ||
        unresolvedAgentMention ||
        submitDisabled ||
        (enabled.model && (modelsError || modelUnavailableReason) && !allowSubmitWithModelError) ||
        submitPending ||
        inputDisabled ||
        !hasComposerContent ||
        attachments.some((item) => item.state === 'uploading')
      );
  const singleActionDisabled = interruptAction
    ? !execution?.stop ||
      execution.stop.visible === false ||
      Boolean(execution.stop.disabled || execution.stop.pending)
    : normalSubmitDisabled;
  const appendDisabled =
    Boolean(unavailableSelectedAgent) ||
    loadingAgentMention ||
    unresolvedAgentMention ||
    Boolean(execution?.append?.disabled) ||
    inputDisabled ||
    !value.trim() ||
    attachments.length > 0 ||
    messageReferences.length > 0 ||
    contentReferences.length > 0;
  const draftActionsDisabled = Boolean(execution?.append?.pending) || Boolean(dispatchingDraftId);

  function canStageComposerDraft() {
    return (
      actionLayout !== 'single' && Boolean(execution?.busy && execution.append) && !appendDisabled
    );
  }

  function stageComposerDraft() {
    const text = value.trim();
    if (!canStageComposerDraft() || !text) return;
    draftIdRef.current += 1;
    setDraftQueue((current) => [...current, { id: `draft-${draftIdRef.current}`, text }]);
    onValueChange('');
  }

  function editComposerDraft(id: string) {
    const item = draftQueue.find((draft) => draft.id === id);
    if (!item || draftActionsDisabled) return;
    const current = value.trim();
    setDraftQueue((queue) => {
      const remaining = queue.filter((draft) => draft.id !== id);
      if (!current) return remaining;
      draftIdRef.current += 1;
      return [...remaining, { id: `draft-${draftIdRef.current}`, text: current }];
    });
    setOpenDraftActionId(undefined);
    onValueChange(item.text);
    requestAnimationFrame(() => composerInputRef.current?.focus());
  }

  function removeComposerDraft(id: string) {
    if (draftActionsDisabled && dispatchingDraftId === id) return;
    setDraftQueue((current) => current.filter((draft) => draft.id !== id));
    if (openDraftActionId === id) setOpenDraftActionId(undefined);
  }

  async function dispatchComposerDraft(id: string, mode: 'steer' | 'queue') {
    const item = draftQueue.find((draft) => draft.id === id);
    const append = execution?.append;
    if (!item || !append || draftActionsDisabled || append.disabled) return;
    setDispatchingDraftId(id);
    setOpenDraftActionId(undefined);
    try {
      const result = await (mode === 'steer'
        ? append.onSteer(item.text)
        : append.onQueue(item.text));
      if (result !== false) {
        setDraftQueue((current) => current.filter((draft) => draft.id !== id));
      }
    } finally {
      setDispatchingDraftId(undefined);
    }
  }

  const hasMobileOptions =
    enabled.permission ||
    enabled.model ||
    Boolean(
      pluginControl ||
      usageMeter ||
      selectedCommand ||
      (execution?.busy &&
        actionLayout !== 'single' &&
        (execution.pause?.visible ||
          execution.continue?.visible ||
          (hasComposerContent &&
            execution.append &&
            execution.stop &&
            execution.stop.visible !== false)))
    );
  function closeMobileOptions() {
    setMobileOptionsOpen(false);
    setPermissionOpen(false);
    setModelMenuOpen(false);
    setPluginMenuOpen(false);
    dismissComposerTrigger();
  }

  const plusControl = enabled.extensions ? (
    <button
      ref={plusTriggerRef}
      className="agent-home-circle-action agent-home-extension-trigger"
      type="button"
      aria-label="打开扩展菜单"
      aria-expanded={plusMenuOpen}
      onClick={activatePlusTrigger}
    >
      <Plus size={20} aria-hidden />
    </button>
  ) : null;

  const composerStartControls = (
    <>
      {!mobile ? plusControl : null}
      {enabled.permission ? (
        <Popover
          open={permissionOpen}
          onOpenChange={setPermissionOpen}
          trigger="click"
          placement="topLeft"
          arrow={false}
          classNames={{ root: 'agent-home-permission-popover' }}
          getPopupContainer={() => document.body}
          content={
            <div className="agent-home-permission-panel" role="menu" aria-label="执行权限">
              <header>
                <h3>应如何批准智能体操作？</h3>
                <button
                  type="button"
                  onClick={() => {
                    setPermissionOpen(false);
                    onOpenPermissionDocs?.();
                  }}
                >
                  了解更多
                </button>
              </header>
              <button
                type="button"
                role="menuitemradio"
                disabled={permissionPending}
                aria-checked={permission === 'always_ask'}
                onClick={() => {
                  onPermissionChange('always_ask');
                  setPermissionOpen(false);
                }}
              >
                <span className="agent-home-permission-option-icon">
                  <Hand size={17} aria-hidden />
                </span>
                <span className="agent-home-permission-option-copy">
                  <b>请求批准</b>
                  <small>会话内部操作之外的工具调用均先询问</small>
                </span>
                {permission === 'always_ask' ? <Check size={17} aria-hidden /> : null}
              </button>
              <button
                type="button"
                role="menuitemradio"
                disabled={permissionPending}
                aria-checked={permission === 'on_demand'}
                onClick={() => {
                  onPermissionChange('on_demand');
                  setPermissionOpen(false);
                }}
              >
                <span className="agent-home-permission-option-icon">
                  <Clock3 size={17} aria-hidden />
                </span>
                <span className="agent-home-permission-option-copy">
                  <b>帮我批准</b>
                  <small>修改已有数据或产生外部影响时询问</small>
                </span>
                {permission === 'on_demand' ? <Check size={17} aria-hidden /> : null}
              </button>
              <button
                className="danger"
                type="button"
                role="menuitemradio"
                disabled={permissionPending}
                aria-checked={permission === 'full_access'}
                onClick={requestFullAccess}
              >
                <span className="agent-home-permission-option-icon">
                  <ShieldAlert size={17} aria-hidden />
                </span>
                <span className="agent-home-permission-option-copy">
                  <b>完全访问权限</b>
                  <small>免除工具调用的批准询问，仍受资源权限和沙箱限制</small>
                </span>
                {permission === 'full_access' ? <Check size={17} aria-hidden /> : null}
              </button>
            </div>
          }
        >
          <button
            className={`agent-home-permission${permission === 'full_access' ? ' danger' : ''}`}
            type="button"
            aria-label="选择执行权限"
            aria-expanded={permissionOpen}
            title={
              permissionPending
                ? '正在更新当前任务权限…'
                : collaborationPermissionLabels[permission]
            }
            disabled={permissionPending}
          >
            {permission === 'full_access' ? (
              <ShieldAlert size={16} aria-hidden />
            ) : (
              <ShieldCheck size={16} aria-hidden />
            )}
            <span className="agent-home-permission-label">
              {collaborationPermissionLabels[permission]}
            </span>
            <ChevronDown size={15} aria-hidden />
          </button>
        </Popover>
      ) : null}
      {selectedCommand ? (
        <button
          type="button"
          className="agent-home-command-selection"
          aria-label={`移除指令 ${selectedCommand.item.nameZh ?? selectedCommand.item.name}`}
          title={`${selectedCommand.item.nameEn ?? selectedCommand.item.name}\n${selectedCommand.item.command ?? composerCommandToken(selectedCommand.item.id)}\n点击取消选择`}
          disabled={inputDisabled}
          onClick={() => {
            selectedCommand.onRemove();
            requestAnimationFrame(() => composerInputRef.current?.focus());
          }}
        >
          <TerminalSquare size={16} aria-hidden />
          <span>{selectedCommand.item.nameZh ?? selectedCommand.item.name}</span>
          <X size={12} className="agent-home-command-selection-remove" aria-hidden />
        </button>
      ) : null}
    </>
  );
  const composerSettingsControls = (
    <>
      {usageMeter}
      {pluginControl ? (
        <Popover
          open={Boolean(pluginCapability) && pluginMenuOpen}
          onOpenChange={(open) => {
            setPluginMenuOpen(open);
            if (open) pluginCapability?.onOpen?.();
          }}
          trigger="click"
          placement="topLeft"
          arrow={false}
          getPopupContainer={() => document.body}
          content={
            pluginCapability ? (
              <div
                className="agent-home-plugin-picker"
                role="listbox"
                aria-label="本轮插件工具"
                aria-multiselectable
              >
                <ComposerCapabilityList
                  group={pluginCapability}
                  onPick={(item) => pickCapability(pluginCapability, item, false)}
                />
              </div>
            ) : null
          }
        >
          <button
            type="button"
            className="agent-home-circle-action agent-home-plugin-control"
            aria-label={
              pluginControl.accessibleLabel ??
              `${pluginControl.label ?? '插件'}，当前 ${pluginControl.count} 项`
            }
            title={pluginControl.detail}
            disabled={pluginControl.disabled}
            onClick={pluginControl.onOpen}
            aria-haspopup={pluginCapability ? 'listbox' : undefined}
            aria-expanded={pluginCapability ? pluginMenuOpen : undefined}
          >
            <Blocks size={16} aria-hidden />
          </button>
        </Popover>
      ) : null}
      {enabled.model ? (
        <Popover
          open={modelMenuOpen}
          onOpenChange={(open) => {
            setModelMenuOpen(open);
            if (!open) {
              setModelMenuView('root');
              setModelSearch('');
            }
          }}
          trigger="click"
          placement="topLeft"
          arrow={false}
          classNames={{ root: 'agent-home-model-popover-shell' }}
          getPopupContainer={() => document.body}
          content={
            <div className="agent-home-model-menu" role="menu" aria-label="任务偏好">
              {modelMenuView === 'root' || modelMenuView === 'model' ? (
                <>
                  <button
                    className={modelMenuView === 'model' ? 'active' : undefined}
                    type="button"
                    role="menuitem"
                    aria-expanded={modelMenuView === 'model'}
                    onClick={toggleModelCascade}
                  >
                    <b>模型</b>
                    <span>
                      {modelsError ? '加载失败' : modelsLoading ? '加载中' : selectedModel}
                    </span>
                    <ChevronRight size={16} aria-hidden />
                  </button>
                  {parameterControls.map((control) => {
                    const current = parameterValue(control);
                    const option = control.options?.find(
                      (candidate) => candidate.value === String(current)
                    );
                    return (
                      <button
                        key={control.id}
                        type="button"
                        role="menuitem"
                        title={control.description}
                        onClick={() => {
                          setActiveParameterId(control.id);
                          setModelMenuView('parameter');
                        }}
                      >
                        <b>{control.label}</b>
                        <span>{option?.label ?? String(current ?? '默认')}</span>
                        <ChevronRight size={16} aria-hidden />
                      </button>
                    );
                  })}
                  {parameterProfile ? (
                    <div className="agent-home-model-advanced">
                      <span>参数选项由模型配置提供</span>
                      <ChevronUp size={14} aria-hidden />
                    </div>
                  ) : null}
                  {(modelsError || modelUnavailableReason) && onModelsConfigure ? (
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        setModelMenuOpen(false);
                        onModelsConfigure();
                      }}
                    >
                      配置模型
                    </button>
                  ) : null}
                  {(modelsError || modelUnavailableReason) && onModelsReload ? (
                    <button
                      type="button"
                      role="menuitem"
                      disabled={modelsLoading}
                      onClick={onModelsReload}
                    >
                      {modelsLoading ? '正在重试…' : '重新加载模型'}
                    </button>
                  ) : null}
                  {modelMenuView === 'model' ? (
                    <section className="agent-home-model-cascade">
                      <header>
                        <button
                          type="button"
                          aria-label="关闭模型选择"
                          onClick={() => {
                            setModelMenuView('root');
                            setModelSearch('');
                          }}
                        >
                          <ChevronLeft size={16} aria-hidden />
                        </button>
                        <h3>选择模型</h3>
                      </header>
                      <div className="agent-home-model-cascade-columns">
                        <nav aria-label="模型供应商">
                          <button
                            type="button"
                            className="agent-home-model-provider-option"
                            role="menuitemradio"
                            aria-label={`${defaultModelLabel}，供应商：系统`}
                            aria-checked={modelId === 'auto'}
                            onClick={() => {
                              onModelChange('auto');
                              setModelMenuView('root');
                              setModelSearch('');
                            }}
                          >
                            <ModelBrandMark label="系统" logoCandidates={[]} system />
                            <span className="agent-home-model-option-copy">
                              <b>跟随默认模型</b>
                              <small>{defaultModelLabel}</small>
                            </span>
                            {modelId === 'auto' ? (
                              <Check size={16} aria-hidden />
                            ) : (
                              <ChevronRight size={16} aria-hidden />
                            )}
                          </button>
                          {modelProviders.map((provider) => (
                            <button
                              key={provider.key}
                              type="button"
                              className="agent-home-model-provider-option"
                              aria-label={`${provider.name}，${provider.personal ? '个人供应商' : `${provider.models.length} 个模型`}`}
                              aria-pressed={activeModelProvider?.key === provider.key}
                              onClick={() => {
                                setModelProviderKey(provider.key);
                                setModelSearch('');
                                onModelProviderSelect?.(provider.key);
                              }}
                            >
                              <ModelBrandMark
                                label={provider.name}
                                logoCandidates={provider.logoCandidates}
                              />
                              <span className="agent-home-model-option-copy">
                                <b>{provider.name}</b>
                                <small>
                                  {provider.personal ? '个人 · ' : ''}
                                  {provider.loading
                                    ? '加载中…'
                                    : provider.personal && !provider.modelsLoaded
                                      ? '点击加载模型'
                                      : `${provider.models.length} 个模型`}
                                </small>
                              </span>
                              <EnterpriseResourceMark
                                enterprise={provider.models.some(
                                  (model) => model.enterpriseProvided === true
                                )}
                              />
                              <ChevronRight size={16} aria-hidden />
                            </button>
                          ))}
                          {modelProvidersError ? (
                            <div role="alert">
                              <p>{modelProvidersError}</p>
                              <button type="button" onClick={onModelProvidersReload}>
                                重试加载供应商
                              </button>
                            </div>
                          ) : null}
                        </nav>
                        <div className="agent-home-model-cascade-models">
                          <div className="agent-home-model-search">
                            <UnifiedSearchInput
                              type="search"
                              aria-label="搜索模型"
                              placeholder="搜索模型名称"
                              value={modelSearch}
                              onChange={(value) => setModelSearch(value)}
                              onKeyDown={(event) => event.stopPropagation()}
                            />
                          </div>
                          <div
                            className="agent-home-model-choice-list"
                            role="group"
                            aria-label={
                              normalizedModelSearch
                                ? '模型搜索结果'
                                : (activeModelProvider?.name ?? '模型')
                            }
                          >
                            {modelsError || modelUnavailableReason ? (
                              <div className="agent-home-model-recovery" role="alert">
                                <p>{modelsError || modelUnavailableReason}</p>
                                <div>
                                  {onModelsReload ? (
                                    <button
                                      type="button"
                                      disabled={modelsLoading}
                                      onClick={onModelsReload}
                                    >
                                      {modelsLoading ? '正在刷新…' : '刷新模型'}
                                    </button>
                                  ) : null}
                                  {onModelsConfigure ? (
                                    <button
                                      type="button"
                                      onClick={() => {
                                        setModelMenuOpen(false);
                                        onModelsConfigure();
                                      }}
                                    >
                                      配置会话模型
                                    </button>
                                  ) : null}
                                </div>
                              </div>
                            ) : null}
                            {!normalizedModelSearch && activeModelProvider?.warning ? (
                              <p className="agent-home-model-empty" role="alert">
                                {activeModelProvider.warning}
                              </p>
                            ) : null}
                            {!normalizedModelSearch && activeModelProvider?.loading ? (
                              <p className="agent-home-model-empty" role="status">
                                正在加载该供应商的模型…
                              </p>
                            ) : !normalizedModelSearch && activeModelProvider?.error ? (
                              <div className="agent-home-model-empty" role="alert">
                                <p>{activeModelProvider.error}</p>
                                <button
                                  type="button"
                                  onClick={() => onModelProviderSelect?.(activeModelProvider.key)}
                                >
                                  重试加载模型
                                </button>
                              </div>
                            ) : filteredProviderModels.length > 0 ? (
                              filteredProviderModels.map((option) => (
                                <button
                                  key={option.value}
                                  type="button"
                                  className="agent-home-model-choice"
                                  role="menuitemradio"
                                  aria-label={`${option.label}，供应商：${option.providerName}`}
                                  aria-checked={modelId === option.value}
                                  disabled={Boolean(option.unavailableReason)}
                                  title={option.unavailableReason}
                                  onClick={() => void selectModelOption(option)}
                                >
                                  <ModelBrandMark
                                    label={option.providerName}
                                    logoCandidates={option.logoCandidates}
                                  />
                                  <span className="agent-home-model-option-copy">
                                    <b>{option.label}</b>
                                    <small>
                                      {option.unavailableReason ??
                                        (option.personalDirect
                                          ? '个人供应商 · 直接使用'
                                          : option.providerName)}
                                    </small>
                                  </span>
                                  <EnterpriseResourceMark
                                    enterprise={option.enterpriseProvided === true}
                                  />
                                  {modelId === option.value ? (
                                    <Check size={16} aria-hidden />
                                  ) : null}
                                </button>
                              ))
                            ) : (
                              <p className="agent-home-model-empty" role="status">
                                {modelsError
                                  ? '模型列表加载失败'
                                  : modelsLoading
                                    ? '正在加载模型…'
                                    : normalizedModelSearch
                                      ? '没有匹配的模型'
                                      : activeModelProvider?.personal &&
                                          !activeModelProvider.modelsLoaded
                                        ? '点击供应商加载模型'
                                        : activeModelProvider?.personal && !normalizedModelSearch
                                          ? '供应商暂未返回可用模型，点击供应商可重新加载'
                                          : activeModelProvider
                                            ? '没有匹配的模型'
                                            : '暂无可用模型'}
                              </p>
                            )}
                            {normalizedModelSearch &&
                            modelProviders.some(
                              (provider) => provider.personal && !provider.modelsLoaded
                            ) ? (
                              <p className="agent-home-model-empty">
                                搜索已加载的模型；个人供应商可点击加载更多模型。
                              </p>
                            ) : null}
                          </div>
                        </div>
                      </div>
                    </section>
                  ) : null}
                </>
              ) : activeParameter ? (
                <section className="agent-home-model-submenu">
                  <header>
                    <button
                      type="button"
                      aria-label="返回任务偏好"
                      onClick={() => setModelMenuView('root')}
                    >
                      <ChevronLeft size={16} aria-hidden />
                    </button>
                    <h3>{activeParameter.label}</h3>
                  </header>
                  {activeParameter.description ? <p>{activeParameter.description}</p> : null}
                  {activeParameter.widget === 'select' ? (
                    (activeParameter.options ?? []).map((option) => (
                      <button
                        key={option.value}
                        type="button"
                        role="menuitemradio"
                        aria-checked={parameterValue(activeParameter) === option.value}
                        onClick={() => {
                          selectParameter(activeParameter, option.value);
                          setModelMenuView('root');
                        }}
                      >
                        <span>{option.label}</span>
                        {parameterValue(activeParameter) === option.value ? (
                          <Check size={16} aria-hidden />
                        ) : null}
                      </button>
                    ))
                  ) : activeParameter.widget === 'toggle' ? (
                    [true, false].map((option) => (
                      <button
                        key={String(option)}
                        type="button"
                        role="menuitemradio"
                        aria-checked={parameterValue(activeParameter) === option}
                        onClick={() => {
                          selectParameter(activeParameter, option);
                          setModelMenuView('root');
                        }}
                      >
                        <span>{option ? '开启' : '关闭'}</span>
                        {parameterValue(activeParameter) === option ? (
                          <Check size={16} aria-hidden />
                        ) : null}
                      </button>
                    ))
                  ) : (
                    <label>
                      <span>{activeParameter.label}</span>
                      <input
                        type="number"
                        min={activeParameter.minimum}
                        max={activeParameter.maximum}
                        value={Number(parameterValue(activeParameter) ?? 0)}
                        onChange={(event) =>
                          selectParameter(activeParameter, Number(event.target.value))
                        }
                      />
                    </label>
                  )}
                </section>
              ) : null}
            </div>
          }
        >
          <button
            className="agent-home-model-config"
            type="button"
            aria-label={modelReadOnly ? `当前模型：${selectedModel}` : '配置模型与执行偏好'}
            disabled={modelReadOnly}
            aria-expanded={modelMenuOpen}
            title={[selectedModel, primaryParameterSummary].filter(Boolean).join(' · ')}
          >
            <span className="agent-home-model-config-icon" aria-hidden>
              <Sparkles size={16} />
            </span>
            <EnterpriseResourceMark
              enterprise={
                modelOptions.find((option) => option.value === effectiveModelId)
                  ?.enterpriseProvided === true
              }
            />
            <span className="agent-home-model-config-name">{selectedModel}</span>
            {primaryParameterSummary ? (
              <span className="agent-home-model-config-thinking">{primaryParameterSummary}</span>
            ) : null}
            {modelReadOnly ? null : <ChevronDown size={14} aria-hidden />}
          </button>
        </Popover>
      ) : null}
    </>
  );
  const canChooseVoiceMode =
    Boolean(onMeetingMode) &&
    !voiceDisabledReason &&
    voice.status !== 'listening' &&
    voice.status !== 'transcribing' &&
    !voiceHoldLocked;
  const composerVoiceControl = (
    <>
      {enabled.voice ? (
        <Popover
          open={canChooseVoiceMode && voiceMenuOpen}
          onOpenChange={(open) => setVoiceMenuOpen(!inputDisabled && canChooseVoiceMode && open)}
          trigger="click"
          placement="topRight"
          arrow={false}
          content={
            <div className="agent-home-voice-menu" role="menu" aria-label="语音与会议">
              <Button
                htmlType="button"
                role="menuitem"
                onClick={() => {
                  setVoiceMenuOpen(false);
                  toggleVoiceInput();
                }}
              >
                <Mic size={18} aria-hidden />
                语音输入
              </Button>
              <Button
                htmlType="button"
                role="menuitem"
                onClick={() => {
                  setVoiceMenuOpen(false);
                  enterMeetingMode();
                }}
              >
                <AudioLines size={18} aria-hidden />
                会议模式
              </Button>
            </div>
          }
        >
          <button
            className={`agent-home-circle-action agent-home-voice${
              voice.status === 'listening' ? ' active' : ''
            }`}
            type="button"
            aria-label={
              canChooseVoiceMode || voiceDisabledReason
                ? '语音与会议'
                : voice.status === 'transcribing'
                  ? '正在完成语音转写'
                  : voiceUnsupportedReason
                    ? '语音输入不可用，查看原因'
                    : voice.status === 'listening'
                      ? '停止语音输入'
                      : '开始语音输入'
            }
            title={
              voiceDisabledReason ||
              (canChooseVoiceMode
                ? '语音输入或会议模式'
                : (voice.error ??
                  (voiceUnsupportedReason
                    ? '语音输入不可用，点击查看原因'
                    : voice.status === 'listening'
                      ? onMeetingMode
                        ? '点击停止语音输入'
                        : '松开结束，上滑录音'
                      : '长按说话')))
            }
            disabled={
              inputDisabled || Boolean(voiceDisabledReason) || voice.status === 'transcribing'
            }
            onContextMenu={(event) => event.preventDefault()}
            onPointerDown={
              canChooseVoiceMode || voiceDisabledReason ? undefined : handleVoicePointerDown
            }
            onPointerMove={handleVoicePointerMove}
            onPointerUp={releaseVoiceHold}
            onPointerCancel={releaseVoiceHold}
            aria-haspopup={canChooseVoiceMode ? 'menu' : undefined}
            aria-expanded={canChooseVoiceMode ? voiceMenuOpen : undefined}
            onClick={canChooseVoiceMode || voiceDisabledReason ? undefined : toggleVoiceInput}
          >
            {voice.status === 'listening' ? (
              <span className="agent-home-voice-bars" aria-hidden>
                <i />
                <i />
                <i />
              </span>
            ) : (
              <Mic size={20} aria-hidden />
            )}
          </button>
        </Popover>
      ) : null}
    </>
  );

  const queueControl = (
    <>
      {enabled.submit && execution?.append ? (
        <button
          className="agent-home-send"
          type="button"
          aria-label={submitLabel}
          title="发送到候选队列，再选择立即发出或排队"
          disabled={appendDisabled}
          onClick={stageComposerDraft}
        >
          <ArrowUp size={21} aria-hidden />
        </button>
      ) : null}
    </>
  );
  const pauseControl = (
    <>
      {execution?.pause?.visible ? (
        <button
          className="agent-home-send agent-home-pause-control"
          type="button"
          aria-label={
            execution?.pause.pending
              ? (execution?.pause.pendingLabel ?? '正在暂停执行')
              : (execution?.pause.label ?? '暂停执行')
          }
          title={execution?.pause.title ?? '当前步骤完成后暂停'}
          disabled={execution?.pause.disabled}
          onClick={execution?.pause.onAction}
        >
          {execution?.pause.pending ? (
            <LoaderCircle className="agent-home-spin" size={18} aria-hidden />
          ) : (
            <Pause size={18} fill="currentColor" aria-hidden />
          )}
        </button>
      ) : null}
    </>
  );
  const resumeControl = (
    <>
      {execution?.continue?.visible ? (
        <button
          className="agent-home-send agent-home-pause-control"
          type="button"
          aria-label={
            execution?.continue.pending
              ? (execution?.continue.pendingLabel ?? '正在继续执行')
              : (execution?.continue.label ?? '继续执行')
          }
          disabled={execution?.continue.disabled}
          onClick={execution?.continue.onAction}
        >
          {execution?.continue.pending ? (
            <LoaderCircle className="agent-home-spin" size={18} aria-hidden />
          ) : (
            <Play size={18} fill="currentColor" aria-hidden />
          )}
        </button>
      ) : null}
    </>
  );
  const stopControl = (
    <>
      {execution?.stop && execution?.stop.visible !== false ? (
        <button
          className="agent-home-send agent-home-stop"
          type="button"
          aria-label={
            execution?.stop.pending
              ? (execution?.stop.pendingLabel ?? '正在停止当前执行')
              : (execution?.stop.label ?? '停止当前执行')
          }
          title={execution?.stop.title}
          disabled={execution?.stop.disabled}
          onClick={execution?.stop.onAction}
        >
          {execution?.stop.pending ? (
            <LoaderCircle className="agent-home-spin" size={18} aria-hidden />
          ) : (
            <Square size={16} fill="currentColor" aria-hidden />
          )}
        </button>
      ) : null}
    </>
  );
  const singleSubmitControl = enabled.submit ? (
    <button
      className="agent-home-send"
      type="button"
      data-action-state={singleActionDisabled ? 'disabled' : interruptAction ? 'interrupt' : 'send'}
      aria-label={interruptAction ? '中断执行' : submitLabel}
      disabled={singleActionDisabled}
      onClick={() => {
        if (interruptAction) execution?.stop?.onAction();
        else void onSubmit();
      }}
    >
      {interruptAction ? (
        <Square size={16} fill="currentColor" aria-hidden />
      ) : submitPending ? (
        <LoaderCircle className="agent-home-spin" size={20} aria-hidden />
      ) : (
        <ArrowUp size={21} aria-hidden />
      )}
    </button>
  ) : null;
  const normalSubmitControl = enabled.submit ? (
    <button
      className="agent-home-send"
      type="button"
      aria-label={submitLabel}
      disabled={normalSubmitDisabled}
      onClick={() => void onSubmit()}
    >
      {submitPending ? (
        <LoaderCircle className="agent-home-spin" size={20} aria-hidden />
      ) : (
        <ArrowUp size={21} aria-hidden />
      )}
    </button>
  ) : null;
  const composerSubmitControls = localCommand ? (
    normalSubmitControl
  ) : actionLayout === 'single' ? (
    singleSubmitControl
  ) : execution?.busy ? (
    <>
      {queueControl}
      {pauseControl}
      {resumeControl}
      {stopControl}
    </>
  ) : (
    normalSubmitControl
  );
  const mobileSubmitControl = localCommand
    ? normalSubmitControl
    : actionLayout === 'single'
      ? singleSubmitControl
      : execution?.busy
        ? hasComposerContent && execution.append
          ? queueControl
          : stopControl
        : normalSubmitControl;
  const mobileExecutionControls =
    actionLayout !== 'single' && execution?.busy ? (
      <>
        {pauseControl}
        {resumeControl}
        {hasComposerContent && execution.append ? stopControl : null}
      </>
    ) : null;

  return (
    <div
      data-mobile={mobile || undefined}
      className={`agent-input-composer${className ? ` ${className}` : ''}${
        fileDropActive ? ' is-dropping-files' : ''
      }`}
      onPaste={handleComposerPaste}
      onDragEnter={handleComposerDragEnter}
      onDragOver={handleComposerDragOver}
      onDragLeave={handleComposerDragLeave}
      onDrop={handleComposerDrop}
    >
      {pluginControl?.panel}
      <Modal
        title={`${unavailableSelectedAgent?.name ?? '智能体'} 状态`}
        overlaySize="compact"
        centered
        open={agentHelpOpen && !!unavailableSelectedAgent}
        onCancel={() => setAgentHelpOpen(false)}
        footer={null}
      >
        <p>
          {unavailableSelectedAgent?.description ||
            '此智能体暂时无法接收任务，请在智能体列表中检查状态或选择其他智能体。'}
        </p>
      </Modal>
      {enabled.suggestions && suggestions.length > 0 ? (
        <div className="agent-input-composer-suggestions" aria-label="建议提示词">
          {suggestions.map((suggestion, index) => (
            <button
              key={`${suggestion}-${index}`}
              type="button"
              className="agent-input-composer-suggestion"
              onClick={() => {
                onValueChange(suggestion);
                onSuggestionSelect?.(suggestion);
                requestAnimationFrame(() => composerInputRef.current?.focus());
              }}
            >
              <Sparkles size={12} aria-hidden />
              <span>{suggestion}</span>
            </button>
          ))}
        </div>
      ) : null}
      {leadingChrome || headerActions ? (
        <div
          className="agent-input-composer-chrome-row"
          style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8 }}
        >
          {leadingChrome}
          {headerActions ? (
            <div
              style={{
                marginLeft: headerActionsAlign === 'end' ? 'auto' : undefined,
                order: headerActionsAlign === 'start' ? -1 : undefined,
                maxWidth: '100%'
              }}
            >
              {headerActions}
            </div>
          ) : null}
        </div>
      ) : null}
      {draftQueue.length ? (
        <section className="agent-home-draft-queue" aria-label="候选队列">
          <header className="agent-home-draft-queue-header">
            <span>{draftQueue.length} 条候选消息</span>
          </header>
          <ul className="agent-home-draft-queue-list">
            {draftQueue.map((item) => {
              const dispatching = dispatchingDraftId === item.id;
              return (
                <li key={item.id} className="agent-home-draft-queue-item">
                  <p>{item.text}</p>
                  <div className="agent-home-draft-queue-actions">
                    <Popover
                      trigger="click"
                      placement="topRight"
                      open={openDraftActionId === item.id}
                      onOpenChange={(open) => setOpenDraftActionId(open ? item.id : undefined)}
                      content={
                        <div
                          className="agent-home-draft-queue-menu"
                          role="menu"
                          aria-label="选择发送方式"
                        >
                          <Button
                            htmlType="button"
                            role="menuitem"
                            disabled={draftActionsDisabled || Boolean(execution?.append?.disabled)}
                            onClick={() => void dispatchComposerDraft(item.id, 'steer')}
                          >
                            <CornerDownRight size={14} aria-hidden />
                            <span>立即发出</span>
                          </Button>
                          <Button
                            htmlType="button"
                            role="menuitem"
                            disabled={draftActionsDisabled || Boolean(execution?.append?.disabled)}
                            onClick={() => void dispatchComposerDraft(item.id, 'queue')}
                          >
                            <ListPlus size={14} aria-hidden />
                            <span>排队</span>
                          </Button>
                        </div>
                      }
                    >
                      <Button
                        htmlType="button"
                        aria-label="选择发送方式"
                        title="选择立即发出或排队"
                        disabled={draftActionsDisabled || Boolean(execution?.append?.disabled)}
                      >
                        {dispatching ? (
                          <LoaderCircle className="agent-home-spin" size={14} aria-hidden />
                        ) : (
                          <ChevronsUpDown size={14} aria-hidden />
                        )}
                      </Button>
                    </Popover>
                    <Button
                      htmlType="button"
                      aria-label="编辑候选消息"
                      title="回到输入框继续编辑"
                      disabled={draftActionsDisabled}
                      onClick={() => editComposerDraft(item.id)}
                    >
                      <Pencil size={14} aria-hidden />
                    </Button>
                    <ConfirmActionButton
                      aria-label="删除候选消息"
                      title="从候选队列删除"
                      disabled={dispatching}
                      confirmTitle="删除这条候选消息？"
                      confirmContent="删除后无法恢复，此操作不会中断正在运行的任务。"
                      onConfirm={() => removeComposerDraft(item.id)}
                      icon={<Trash2 size={14} aria-hidden />}
                    />
                  </div>
                </li>
              );
            })}
          </ul>
        </section>
      ) : null}
      {contextControls ? (
        <div className="agent-input-composer-context-bar" role="group" aria-label="会话上下文">
          {contextControls}
        </div>
      ) : null}
      {attachedTop ? <div className="agent-input-composer-attached">{attachedTop}</div> : null}
      <AgentComposer
        ariaLabel={ariaLabel}
        className={`agent-home-composer-host${attachedTop ? ' is-attached' : ''}`}
        density={density}
        surfaceClassName={`agent-home-composer${surfaceClassName ? ` ${surfaceClassName}` : ''}`}
      >
        {connection ? (
          <span
            className={`agent-home-ws-status is-${connection.status}`}
            role="status"
            aria-label={`实时连接：${connection.label}`}
            title={`WebSocket：${connection.label}`}
          />
        ) : null}
        {interactionContent != null ? (
          interactionContent
        ) : (
          <>
            {meetingPreparation && onMeetingMode ? (
              <section className="agent-home-meeting-preparation" aria-label="会议录音准备">
                <AudioLines size={22} aria-hidden />
                <div>
                  <strong>会议录音已准备</strong>
                  <p>开始后实时转写，并按当前配置整理纪要。</p>
                </div>
                <button
                  type="button"
                  className="agent-home-meeting-start"
                  onClick={enterMeetingMode}
                >
                  开始录音
                </button>
                <button
                  type="button"
                  aria-label="关闭录音准备"
                  onClick={meetingPreparation.onDismiss}
                >
                  <X size={16} />
                </button>
              </section>
            ) : null}
            {mobile && mobileOptionsOpen ? (
              <div
                className="agent-home-mobile-options"
                role="group"
                aria-label="输入选项"
                onKeyDown={(event) => {
                  if (event.key === 'Escape') {
                    closeMobileOptions();
                    composerInputRef.current?.focus();
                  }
                }}
              >
                {composerStartControls}
                {composerSettingsControls}
                {mobileExecutionControls}
              </div>
            ) : null}
            <AgentComposerInput
              ref={composerInputRef}
              inputAriaLabel={inputAriaLabel}
              disabled={inputDisabled}
              maxRows={mobile ? 1 : 8}
              minRows={1}
              placeholder={placeholder}
              submitOnEnter={false}
              value={value}
              wrapperClassName="agent-home-composer-input-stack"
              inlineTags={inlineTokens}
              before={
                <div className="agent-home-input-context">
                  {inputContext}
                  {visibleRuntimeMode ||
                  chromeCapabilities.length ||
                  contentReferences.length ||
                  messageReferences.length ||
                  attachments.length ? (
                    <>
                      {chromeCapabilities.length || visibleRuntimeMode ? (
                        <div className="agent-home-composer-context" aria-label="本轮使用的能力">
                          {chromeCapabilities.map(({ group, item, members }) => {
                            const GroupIcon = group.icon;
                            return (
                              <span
                                key={`${group.id}:${item.id}`}
                                className="agent-home-composer-mode agent-home-composer-capability"
                                data-warning={item.warning ? 'true' : undefined}
                                title={item.warning ?? item.description ?? item.name}
                              >
                                <GroupIcon size={13} aria-hidden />
                                <span className="agent-home-composer-mode-label">
                                  {group.label}
                                </span>
                                <EnterpriseResourceMark
                                  enterprise={item.enterpriseProvided === true}
                                />
                                <span className="agent-home-composer-mode-name">{item.name}</span>
                                <button
                                  type="button"
                                  className="agent-home-composer-mode-remove"
                                  aria-label={`移除${group.label} ${item.name}`}
                                  disabled={inputDisabled}
                                  onClick={() =>
                                    members.forEach((member) => group.onToggle(member, false))
                                  }
                                >
                                  <X size={12} aria-hidden />
                                </button>
                              </span>
                            );
                          })}
                          {visibleRuntimeMode ? (
                            <span
                              className="agent-home-composer-mode"
                              role="status"
                              aria-label="已选执行机制"
                              title={visibleRuntimeMode.mechanism.idea}
                            >
                              <WandSparkles size={13} aria-hidden />
                              <span className="agent-home-composer-mode-label">机制</span>
                              <span className="agent-home-composer-mode-name">
                                {visibleRuntimeMode.name}
                              </span>
                              {runtimeModes?.onReset ? (
                                <button
                                  type="button"
                                  className="agent-home-composer-mode-remove"
                                  aria-label={`移除执行机制 ${visibleRuntimeMode.name}，使用默认机制`}
                                  title="使用默认机制"
                                  onClick={runtimeModes.onReset}
                                >
                                  <X size={12} aria-hidden />
                                </button>
                              ) : null}
                            </span>
                          ) : null}
                        </div>
                      ) : null}
                      {contentReferences.length ? (
                        <section
                          className="agent-home-content-references"
                          aria-label="已引用文件内容"
                        >
                          <header className="agent-home-content-references-summary">
                            <span>
                              <FileText size={13} aria-hidden />
                              文件内容
                            </span>
                            <small>{contentReferences.length} 个引用</small>
                          </header>
                          {contentReferences.map((reference, referenceIndex) => {
                            const expanded = expandedContentReferenceId === reference.id;
                            const sequence = referenceIndex + 1;
                            return (
                              <article
                                key={reference.id}
                                className={expanded ? 'is-expanded' : undefined}
                                aria-label={`文件内容引用 ${sequence}：${reference.location}`}
                              >
                                <header>
                                  <button
                                    type="button"
                                    className="agent-home-content-reference-location"
                                    aria-label={`${expanded ? '收起并定位' : '展开并定位'}引用 ${sequence}：${reference.location}`}
                                    aria-expanded={expanded}
                                    onClick={() => {
                                      setExpandedContentReferenceId((current) =>
                                        current === reference.id ? undefined : reference.id
                                      );
                                      onContentReferenceSelect?.(reference);
                                    }}
                                  >
                                    <span className="agent-home-content-reference-sequence">
                                      {sequence}
                                    </span>
                                    <span>
                                      <strong>{reference.title}</strong>
                                      <small>{reference.location}</small>
                                      <small>
                                        {reference.items.length
                                          ? `${reference.items.length} 条批注`
                                          : '仅引用范围'}
                                        {reference.detail ? ` · ${reference.detail}` : ''}
                                      </small>
                                    </span>
                                    {expanded ? (
                                      <ChevronUp size={14} aria-hidden />
                                    ) : (
                                      <ChevronDown size={14} aria-hidden />
                                    )}
                                  </button>
                                  <button
                                    type="button"
                                    className="agent-home-content-reference-remove"
                                    aria-label={`移除文件内容引用 ${sequence}`}
                                    onClick={() => onContentReferenceRemove?.(reference)}
                                  >
                                    <X size={14} aria-hidden />
                                  </button>
                                </header>
                                {expanded && reference.items.length ? (
                                  <div className="agent-home-content-reference-items">
                                    {reference.items.map((item, index) => (
                                      <div key={item.id}>
                                        <textarea
                                          aria-label={`编辑引用 ${sequence} 的批注 ${index + 1}`}
                                          rows={1}
                                          maxLength={1000}
                                          value={item.text}
                                          onChange={(event) =>
                                            onContentReferenceItemChange?.(
                                              reference,
                                              item.id,
                                              event.target.value
                                            )
                                          }
                                          onBlur={(event) =>
                                            onContentReferenceItemCommit?.(
                                              reference,
                                              item.id,
                                              event.currentTarget.value
                                            )
                                          }
                                        />
                                        <button
                                          type="button"
                                          aria-label={`移除引用 ${sequence} 的批注 ${index + 1}`}
                                          onClick={() =>
                                            onContentReferenceItemRemove?.(reference, item.id)
                                          }
                                        >
                                          <X size={12} aria-hidden />
                                        </button>
                                      </div>
                                    ))}
                                  </div>
                                ) : expanded ? (
                                  <small className="agent-home-content-reference-empty">
                                    未引用批注，可在下方继续描述修改要求
                                  </small>
                                ) : null}
                              </article>
                            );
                          })}
                        </section>
                      ) : null}
                      {messageReferences.length ? (
                        <div className="agent-home-message-references" aria-label="已引用消息">
                          <header>
                            <AtSign size={14} aria-hidden />
                            <strong>引用上下文</strong>
                            <small>{messageReferences.length} 条</small>
                          </header>
                          <div>
                            {messageReferences.map((reference) => (
                              <button
                                key={reference.id}
                                type="button"
                                aria-label={`移除引用 ${reference.author}：${messageReferencePreview(reference.content)}`}
                                onClick={() => onMessageReferenceRemove?.(reference)}
                              >
                                <span>{reference.author}</span>
                                <small>{messageReferencePreview(reference.content)}</small>
                                <i aria-hidden>×</i>
                              </button>
                            ))}
                          </div>
                        </div>
                      ) : null}
                      {attachments.length ? (
                        <ComposerAttachmentList
                          attachments={attachments}
                          onAttachmentPreview={onAttachmentPreview}
                          onAttachmentRemove={onAttachmentRemove}
                        />
                      ) : null}
                    </>
                  ) : null}
                </div>
              }
              onClick={rememberComposerCaret}
              onKeyDown={handleComposerKeyDown}
              onKeyUp={rememberComposerCaret}
              onSelect={rememberComposerCaret}
              onValueChange={(next) => {
                setPlusMenuOpen(false);
                caretRef.current = composerInputRef.current?.selectionStart ?? next.length;
                removeDeletedInlineSelections(next);
                onValueChange(next);
              }}
            />
            {composerPaletteKind ? (
              <ComposerPalettePortal>
                <div
                  ref={paletteRef}
                  onKeyDown={(event) => {
                    if (!plusCascadeOpen || event.defaultPrevented) return;
                    if (
                      event.key === 'ArrowRight' &&
                      event.target instanceof HTMLButtonElement &&
                      event.target.getAttribute('aria-haspopup')
                    ) {
                      event.preventDefault();
                      event.target.click();
                      return;
                    }
                    if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) return;
                    const buttons = [
                      ...event.currentTarget.querySelectorAll<HTMLButtonElement>(
                        'button:not(:disabled)'
                      )
                    ];
                    if (!buttons.length) return;
                    event.preventDefault();
                    const index = buttons.indexOf(document.activeElement as HTMLButtonElement);
                    const next =
                      event.key === 'Home'
                        ? 0
                        : event.key === 'End'
                          ? buttons.length - 1
                          : (index + (event.key === 'ArrowDown' ? 1 : -1) + buttons.length) %
                            buttons.length;
                    buttons[next]?.focus();
                  }}
                  className={`agent-home-composer-palette${plusCascadeOpen ? ' is-cascade' : ''}`}
                  role={plusCascadeOpen ? 'menu' : 'listbox'}
                  aria-label={
                    composerPaletteKind === 'plus'
                      ? '添加内容'
                      : composerPaletteKind === 'mention'
                        ? '选择智能体'
                        : '选择快捷指令'
                  }
                >
                  {plusCascadeOpen ? null : (
                    <header>
                      <strong>
                        {composerPaletteKind === 'plus'
                          ? '+ 添加内容'
                          : composerPaletteKind === 'mention'
                            ? '@ 指定智能体'
                            : '/ 快捷指令'}
                      </strong>
                      <span>
                        {composerPaletteKind === 'plus'
                          ? capabilities.length
                            ? '添加文件，选择技能、工具、智能体或执行机制'
                            : '添加文件、图片，指定智能体，或选择执行机制'
                          : composerPaletteKind === 'mention'
                            ? '将请求交给明确的执行者'
                            : capabilities.length
                              ? '按名称搜索技能、工具与执行机制，回车选择第一项'
                              : '选择执行机制，或插入常用任务模板'}
                      </span>
                    </header>
                  )}
                  {composerPaletteKind === 'mention' ? (
                    mentionSuggestions.length ? (
                      <div className="agent-home-palette-options">
                        {mentionSuggestions.map((agent) => (
                          <ComposerAgentOption
                            key={agent.id}
                            agent={agent}
                            selected={selectedParticipants.some(
                              (item) => item.kind === 'agent' && item.id === agent.id
                            )}
                            onSelect={() => selectMention(agent)}
                          />
                        ))}
                      </div>
                    ) : (
                      <p className="agent-home-palette-empty">没有匹配的智能体</p>
                    )
                  ) : plusCascadeOpen ? (
                    <ComposerPlusCascade
                      taskMode={taskMode}
                      extensionActions={extensionActions}
                      onSelectExtension={(action) => {
                        dismissComposerTrigger();
                        action.onSelect();
                      }}
                      fileVisible={fileOptionVisible}
                      capabilities={capabilities}
                      onPickCapability={(group, item) => pickCapability(group, item, false)}
                      agentsEnabled={enabled.agents}
                      agentsLoading={agentsLoading}
                      agents={agents}
                      selectedParticipants={selectedParticipants}
                      skillsEnabled={enabled.quickCommands}
                      onCloseMode={closeRuntimeModeMenu}
                      commands={commands}
                      openKey={plusCascadeKey}
                      onOpenKeyChange={setPlusCascadeKey}
                      onAttach={handleAttachmentSelect}
                      onSelectAgent={selectMention}
                      onSelectCommand={selectComposerCommand}
                      onSelectSkill={selectQuickCommand}
                    />
                  ) : (
                    <div className="agent-home-palette-groups">
                      {composerPaletteKind === 'plus'
                        ? extensionActions
                            .filter((action) =>
                              matchesComposerQuery(
                                normalizedTriggerQuery,
                                action.label,
                                action.description
                              )
                            )
                            .map((action) => (
                              <ComposerPaletteOption
                                key={action.id}
                                icon={action.icon}
                                name={action.label}
                                description={action.description}
                                disabled={action.disabled}
                                onSelect={() => {
                                  dismissComposerTrigger();
                                  action.onSelect();
                                }}
                              />
                            ))
                        : null}
                      {composerPaletteKind === 'plus' && fileOptionVisible ? (
                        <section aria-label="附件">
                          <div className="agent-home-palette-options compact">
                            <ComposerPaletteOption
                              icon={Paperclip}
                              name="附件"
                              description="添加本轮消息所需的文件、图片或文档"
                              onSelect={handleAttachmentSelect}
                            />
                          </div>
                        </section>
                      ) : null}
                      {composerPaletteKind === 'plus' && enabled.agents ? (
                        <section aria-label="智能体">
                          <h3>智能体</h3>
                          {agentsLoading ? (
                            <p className="agent-home-palette-empty">正在加载…</p>
                          ) : agents.length === 0 ? (
                            <p className="agent-home-palette-empty">暂无可用的智能体</p>
                          ) : mentionSuggestions.length === 0 ? (
                            <p className="agent-home-palette-empty">没有匹配的智能体</p>
                          ) : (
                            <div className="agent-home-palette-options compact">
                              {mentionSuggestions.map((agent) => (
                                <ComposerAgentOption
                                  key={agent.id}
                                  agent={agent}
                                  selected={selectedParticipants.some(
                                    (item) => item.kind === 'agent' && item.id === agent.id
                                  )}
                                  onSelect={() => selectMention(agent)}
                                />
                              ))}
                            </div>
                          )}
                        </section>
                      ) : null}
                      {capabilities.map((group) =>
                        !normalizedTriggerQuery ||
                        group.items.some((item) =>
                          matchesComposerQuery(
                            normalizedTriggerQuery,
                            item.name,
                            item.description,
                            item.group
                          )
                        ) ? (
                          <section key={group.id} aria-label={group.label}>
                            <h3>{group.label}</h3>
                            <ComposerCapabilityList
                              group={group}
                              query={normalizedTriggerQuery}
                              maxVisible={normalizedTriggerQuery ? undefined : 6}
                              onPick={(item) => pickCapability(group, item, true)}
                            />
                          </section>
                        ) : null
                      )}
                      {composerPaletteKind === 'slash' && commandSuggestions.length ? (
                        <section aria-label="指令">
                          <h3>指令</h3>
                          <div className="agent-home-palette-options compact">
                            {commandSuggestions.map((command) => (
                              <ComposerPaletteOption
                                key={command.id}
                                icon={TerminalSquare}
                                name={
                                  command.pending
                                    ? command.pendingName || command.nameZh || command.name
                                    : (command.nameZh ?? command.name)
                                }
                                description={composerHostCommandDescription(command)}
                                disabled={command.disabled || command.pending}
                                onSelect={() => selectComposerCommand(command)}
                              />
                            ))}
                          </div>
                        </section>
                      ) : null}
                      {enabled.runtimeModes && runtimeModes ? (
                        <section aria-label="执行机制">
                          <RuntimeModeMenu
                            control={runtimeModes}
                            query={normalizedTriggerQuery}
                            onClose={closeRuntimeModeMenu}
                          />
                        </section>
                      ) : null}
                      {orchestrationModeSuggestions.length ? (
                        <section aria-label="执行机制">
                          <h3>执行机制</h3>
                          <div className="agent-home-palette-options compact">
                            {orchestrationModeSuggestions.map((option) => {
                              const CollaborationModeIcon = collaborationModeIcons[option];
                              return (
                                <ComposerPaletteOption
                                  key={option}
                                  icon={CollaborationModeIcon}
                                  name={collaborationModeLabels[option]}
                                  description={collaborationModeDescriptions[option]}
                                  selected={collaborationMode === option}
                                  onSelect={() => selectCollaborationMode(option)}
                                />
                              );
                            })}
                          </div>
                        </section>
                      ) : null}
                      {skillCommandSuggestions.length ? (
                        <section aria-label="技能">
                          <h3>技能</h3>
                          <div className="agent-home-palette-options compact">
                            {skillCommandSuggestions.map((command) => (
                              <ComposerPaletteOption
                                key={command.id}
                                icon={Sparkles}
                                name={`/${command.name}`}
                                description={command.description}
                                onSelect={() => selectQuickCommand(command)}
                              />
                            ))}
                          </div>
                        </section>
                      ) : null}
                    </div>
                  )}
                </div>
              </ComposerPalettePortal>
            ) : null}
            {loadingAgentMention ? (
              <div className="agent-home-model-error" role="status">
                正在加载智能体，请稍候…
              </div>
            ) : unresolvedAgentMention ? (
              <div className="agent-home-model-error" role="alert">
                {leadingMentionAgents.length > 1
                  ? '存在同名智能体，请从 @ 列表中选择具体的执行者后发送。'
                  : '请确认这次请求的执行智能体。'}
                {leadingMentionAgents.length === 1 ? (
                  <button
                    type="button"
                    onClick={() =>
                      leadingMentionAgents[0]!.disabled
                        ? leadingMentionAgents[0]!.onUnavailable?.()
                        : onSelectedParticipantsChange?.([
                            {
                              id: leadingMentionAgents[0]!.id,
                              kind: 'agent',
                              name: leadingMentionAgents[0]!.name
                            }
                          ])
                    }
                  >
                    {leadingMentionAgents[0]!.disabled
                      ? (leadingMentionAgents[0]!.actionLabel ?? '查看启用条件')
                      : `使用 ${leadingMentionAgents[0]!.name}`}
                  </button>
                ) : null}
              </div>
            ) : null}
            <AgentComposerToolbar
              className="agent-home-composer-actions"
              start={
                mobile ? (
                  <>
                    {plusControl}
                    {hasMobileOptions ? (
                      <button
                        type="button"
                        className="agent-home-circle-action"
                        aria-label="输入选项"
                        aria-expanded={mobileOptionsOpen}
                        onClick={() =>
                          mobileOptionsOpen ? closeMobileOptions() : setMobileOptionsOpen(true)
                        }
                      >
                        <Settings2 size={20} aria-hidden />
                      </button>
                    ) : null}
                  </>
                ) : (
                  <>
                    {composerStartControls}
                    {settingsPlacement === 'start' ? composerSettingsControls : null}
                  </>
                )
              }
              end={
                <>
                  {unavailableSelectedAgent && (
                    <Button
                      type="text"
                      title={unavailableSelectedAgent.description}
                      onClick={() =>
                        unavailableSelectedAgent.onUnavailable
                          ? unavailableSelectedAgent.onUnavailable()
                          : setAgentHelpOpen(true)
                      }
                    >
                      {unavailableSelectedAgent.actionLabel ??
                        `查看 ${unavailableSelectedAgent.name} 状态`}
                    </Button>
                  )}
                  {mobile || settingsPlacement === 'start' ? null : composerSettingsControls}
                  {composerVoiceControl}
                  {mobile ? mobileSubmitControl : composerSubmitControls}
                </>
              }
            />
            {voiceHoldActive && !voiceHoldLocked ? (
              <div className="agent-home-voice-hold is-pressing" role="status">
                <span className="agent-home-voice-bars" aria-hidden>
                  <i />
                  <i />
                  <i />
                </span>
                <span>松开结束，上滑录音</span>
              </div>
            ) : null}
            {voiceHoldLocked ? (
              <div className="agent-home-voice-hold" role="dialog" aria-label="语音录入中">
                <span className="agent-home-voice-bars" aria-hidden>
                  <i />
                  <i />
                  <i />
                </span>
                <span className="agent-home-voice-hold-copy">
                  <strong>正在聆听</strong>
                  <small>识别文字会实时填入输入框</small>
                </span>
                {onMeetingMode ? (
                  <button
                    type="button"
                    className="agent-home-voice-hold-meeting"
                    onClick={enterMeetingMode}
                  >
                    <AudioLines size={15} aria-hidden />
                    会议模式
                  </button>
                ) : null}
                <button
                  type="button"
                  className="agent-home-voice-hold-cancel"
                  onClick={cancelVoiceHold}
                >
                  取消
                </button>
                <button
                  type="button"
                  className="agent-home-voice-hold-done"
                  onClick={finishVoiceHold}
                >
                  完成
                </button>
              </div>
            ) : null}
            {enabled.files && onFilesSelected ? (
              <input
                ref={fileInputRef}
                hidden
                type="file"
                multiple
                accept={AGENT_COMPOSER_FILE_ACCEPT}
                tabIndex={-1}
                onChange={(event) => {
                  const input = event.currentTarget;
                  if (input.files) acceptComposerFiles(Array.from(input.files));
                  input.value = '';
                }}
              />
            ) : null}
          </>
        )}
      </AgentComposer>
      {enabled.permission && fullAccessConfirmOpen ? (
        <AgentFullAccessConfirmation
          onCancel={closeFullAccessConfirmation}
          onConfirm={enableFullAccess}
        />
      ) : null}
      <Modal
        open={voiceHelpOpen}
        title="语音输入不可用"
        overlaySize="compact"
        okText="知道了"
        cancelButtonProps={{ style: { display: 'none' } }}
        onOk={() => setVoiceHelpOpen(false)}
        onCancel={() => setVoiceHelpOpen(false)}
        destroyOnHidden
      >
        <div className="agent-home-voice-help">
          <div className="agent-home-voice-help-icon">
            <Mic size={20} aria-hidden />
          </div>
          {voiceUnsupportedReason === 'local' ? (
            <p>当前设备的语音服务不可用，请确认桌面宿主与系统密钥库正常运行后重试。</p>
          ) : voiceUnsupportedReason === 'desktop' ? (
            <p>
              桌面应用不支持浏览器语音识别，请在设置的「语音输入」中选择流式识别并配置语音服务。
            </p>
          ) : voiceUnsupportedReason === 'insecure' ? (
            <div>
              <p>语音识别只在 HTTPS 环境下可用，当前是不安全的 HTTP 连接。</p>
              <ul>
                <li>本机开发：用 http://localhost 访问</li>
                <li>真机调试或部署：为站点启用 HTTPS</li>
              </ul>
            </div>
          ) : voiceMode === 'stream' ? (
            <p>{streamingSpeechCaptureUnsupportedMessage()}</p>
          ) : (
            <p>当前浏览器不支持语音识别，请改用较新版本的 Chrome、Edge 或 Safari。</p>
          )}
        </div>
      </Modal>
      <Modal
        open={voiceErrorOpen}
        title="语音输入失败"
        overlaySize="compact"
        okText="知道了"
        cancelButtonProps={{ style: { display: 'none' } }}
        onOk={() => {
          setVoiceErrorOpen(false);
          voice.clearError();
        }}
        onCancel={() => {
          setVoiceErrorOpen(false);
          voice.clearError();
        }}
        destroyOnHidden
      >
        <div className="agent-home-voice-help">
          <div className="agent-home-voice-help-icon is-error">
            <ShieldAlert size={20} aria-hidden />
          </div>
          <div>
            <p>{voice.error}</p>
            <ul>
              {desktopHost ? (
                <>
                  <li>在系统设置的隐私权限中允许 KeeCo 使用麦克风，修改后重启应用</li>
                  <li>检查语音输入设置中的服务配置及网络连接</li>
                </>
              ) : (
                <>
                  {voiceMode === 'browser' ? (
                    <li>浏览器语音服务可能不可达，可检查网络或切换流式识别</li>
                  ) : (
                    <li>检查语音输入设置中的服务配置及网络连接</li>
                  )}
                  <li>权限被拒时，在浏览器设置中允许使用麦克风</li>
                  <li>确认通过 HTTPS 或 localhost 访问</li>
                </>
              )}
            </ul>
          </div>
        </div>
      </Modal>
    </div>
  );
}

function ComposerPlusCascade({
  taskMode,
  extensionActions,
  onSelectExtension,
  fileVisible,
  capabilities,
  onPickCapability,
  agentsEnabled,
  agentsLoading,
  agents,
  selectedParticipants,
  skillsEnabled,
  onCloseMode,
  commands,
  openKey,
  onOpenKeyChange,
  onAttach,
  onSelectAgent,
  onSelectCommand,
  onSelectSkill
}: {
  taskMode?: TaskModeSelection;
  extensionActions: readonly AgentInputComposerExtensionAction[];
  onSelectExtension: (action: AgentInputComposerExtensionAction) => void;
  fileVisible: boolean;
  capabilities: readonly AgentInputComposerCapabilityGroup[];
  onPickCapability: (
    group: AgentInputComposerCapabilityGroup,
    item: AgentInputComposerCapabilityItem
  ) => void;
  agentsEnabled: boolean;
  agentsLoading: boolean;
  agents: AgentInputComposerAgent[];
  selectedParticipants: AgentInputComposerParticipant[];
  skillsEnabled: boolean;
  onCloseMode: () => void;
  commands: readonly AgentInputComposerCommand[];
  openKey: PlusCascadeKey | null;
  onOpenKeyChange: (key: PlusCascadeKey | null) => void;
  onAttach: () => void;
  onSelectAgent: (agent: AgentInputComposerAgent) => void;
  onSelectCommand: (command: AgentInputComposerCommand) => void;
  onSelectSkill: (command: (typeof composerQuickCommands)[number]) => void;
}) {
  const authoringCommands = commands.filter((command) => !command.onExecute);
  const actionCommands = commands.filter((command) => command.onExecute);
  return (
    <div className="agent-home-palette-cascade">
      <p className="agent-home-palette-section-label">添加</p>
      {fileVisible ? (
        <ComposerPlusCategory
          icon={Paperclip}
          label="附件"
          description="添加文件或图片"
          onHover={() => onOpenKeyChange(null)}
          onSelect={onAttach}
        />
      ) : null}
      {extensionActions.map((action) => (
        <ComposerPlusCategory
          key={action.id}
          icon={action.icon}
          label={action.label}
          description={action.description}
          disabled={action.disabled}
          onHover={() => onOpenKeyChange(null)}
          onSelect={() => onSelectExtension(action)}
        />
      ))}
      {capabilities.length ? (
        <div className="agent-home-palette-separator" role="separator" />
      ) : null}
      {capabilities.map((group) => {
        const key = `capability:${group.id}` as const;
        const count = group.items.filter((item) => item.selected).length;
        return (
          <ComposerPlusCategory
            key={key}
            icon={group.icon}
            label={group.label}
            description={group.description}
            count={count}
            multiselectable
            open={openKey === key}
            onHover={() => onOpenKeyChange(key)}
          >
            <header className="agent-home-palette-flyout-head">
              <strong>{group.label}</strong>
              <span>
                {group.limit ? `已选 ${count}/${group.limit} · ` : count ? `已选 ${count} · ` : ''}
                {group.description}
              </span>
            </header>
            <ComposerCapabilityList
              group={group}
              onPick={(item) => onPickCapability(group, item)}
            />
          </ComposerPlusCategory>
        );
      })}
      {capabilities.length ? (
        <div className="agent-home-palette-separator" role="separator" />
      ) : null}
      {agentsEnabled ? (
        <ComposerPlusCategory
          icon={Bot}
          label="智能体"
          description="选择负责处理请求的智能体"
          open={openKey === 'agent'}
          onHover={() => onOpenKeyChange('agent')}
        >
          {agentsLoading ? (
            <p className="agent-home-palette-empty">正在加载…</p>
          ) : agents.length === 0 ? (
            <p className="agent-home-palette-empty">暂无可用的智能体</p>
          ) : (
            <div className="agent-home-palette-options compact">
              {agents.map((agent) => (
                <ComposerAgentOption
                  key={agent.id}
                  agent={agent}
                  selected={selectedParticipants.some(
                    (item) => item.kind === 'agent' && item.id === agent.id
                  )}
                  onSelect={() => onSelectAgent(agent)}
                />
              ))}
            </div>
          )}
        </ComposerPlusCategory>
      ) : null}
      {skillsEnabled ? (
        <ComposerPlusCategory
          icon={Sparkles}
          label="技能"
          description="为这次请求添加技能"
          open={openKey === 'skill'}
          onHover={() => onOpenKeyChange('skill')}
        >
          <div className="agent-home-palette-options compact">
            {composerQuickCommands.map((command) => (
              <ComposerPaletteOption
                key={command.id}
                icon={Sparkles}
                name={`/${command.name}`}
                description={command.description}
                onSelect={() => onSelectSkill(command)}
              />
            ))}
          </div>
        </ComposerPlusCategory>
      ) : null}
      {authoringCommands.length ? (
        <ComposerPlusCategory
          icon={TerminalSquare}
          label="指令"
          description="使用会话快捷操作"
          open={openKey === 'command'}
          onHover={() => onOpenKeyChange('command')}
        >
          <div className="agent-home-palette-options compact">
            {authoringCommands.map((command) => (
              <ComposerPaletteOption
                key={command.id}
                icon={Sparkles}
                name={
                  command.pending
                    ? command.pendingName || command.nameZh || command.name
                    : (command.nameZh ?? command.name)
                }
                description={composerHostCommandDescription(command)}
                disabled={command.disabled || command.pending}
                onSelect={() => onSelectCommand(command)}
              />
            ))}
          </div>
        </ComposerPlusCategory>
      ) : null}
      {taskMode ? (
        <TaskModeMenu control={taskMode} onClose={onCloseMode} autoFocus={false} />
      ) : null}
      {actionCommands.length ? (
        <>
          <p className="agent-home-palette-section-label">指令</p>
          {actionCommands.map((command) => (
            <ComposerPlusCategory
              key={command.id}
              icon={command.icon ?? TerminalSquare}
              label={command.nameZh ?? command.name}
              description={`${command.command ?? composerCommandToken(command.id)} · ${command.description}`}
              disabled={command.disabled || command.pending}
              onHover={() => onOpenKeyChange(null)}
              onSelect={() => onSelectCommand(command)}
            />
          ))}
        </>
      ) : null}
    </div>
  );
}

function ComposerPlusCategory({
  children,
  icon: Icon,
  label,
  description,
  count = 0,
  multiselectable = false,
  open = false,
  runtimeModeMenu = false,
  disabled,
  onHover,
  onSelect
}: {
  children?: ReactNode;
  icon: LucideIcon;
  label: string;
  description?: string;
  count?: number;
  multiselectable?: boolean;
  open?: boolean;
  runtimeModeMenu?: boolean;
  disabled?: boolean;
  onHover?: () => void;
  onSelect?: () => void;
}) {
  const hasMenu = children != null;
  const flyoutRef = useRef<HTMLDivElement>(null);
  useComposerOverlayPosition(flyoutRef, hasMenu && open);
  return (
    <div
      className={`agent-home-palette-cascade-item${open ? ' is-open' : ''}`}
      onMouseEnter={onHover}
    >
      <button
        type="button"
        role="menuitem"
        aria-label={label}
        disabled={disabled}
        aria-haspopup={hasMenu ? (runtimeModeMenu ? 'menu' : 'listbox') : undefined}
        aria-expanded={hasMenu ? open : undefined}
        onClick={hasMenu ? onHover : onSelect}
      >
        <Icon size={16} aria-hidden />
        <span>
          {label}
          {description ? (
            <small className="agent-home-palette-category-description">{description}</small>
          ) : null}
          {count ? (
            <em className="agent-home-palette-count" aria-label={`已选 ${count} 项`}>
              {count}
            </em>
          ) : null}
        </span>
        {hasMenu ? (
          <ChevronRight className="agent-home-palette-cascade-chevron" size={14} aria-hidden />
        ) : null}
      </button>
      {hasMenu && open ? (
        <div
          ref={flyoutRef}
          className={`agent-home-palette-flyout${runtimeModeMenu ? ' is-runtime-mode' : ''}`}
          role={runtimeModeMenu ? undefined : 'listbox'}
          aria-label={runtimeModeMenu ? undefined : label}
          aria-multiselectable={multiselectable || undefined}
        >
          {children}
        </div>
      ) : null}
    </div>
  );
}

function ComposerAgentOption({
  agent,
  selected,
  onSelect
}: {
  agent: AgentInputComposerAgent;
  selected: boolean;
  onSelect: () => void;
}) {
  const option = (
    <ComposerPaletteOption
      icon={Bot}
      name={agent.name}
      iconUrl={agent.iconUrl}
      badge={agent.badge}
      enterpriseProvided={agent.enterpriseProvided}
      description={agent.description ?? '指定此智能体完成请求'}
      disabled={agent.disabled}
      selected={selected}
      onSelect={onSelect}
    />
  );
  return agent.disabled && agent.onUnavailable ? (
    <div className="agent-home-unavailable-agent">
      {option}
      <button type="button" onClick={agent.onUnavailable}>
        {agent.actionLabel ?? '查看启用条件'}
      </button>
    </div>
  ) : (
    option
  );
}

function ComposerPaletteOption({
  enterpriseProvided = false,
  checkable = false,
  description,
  disabled = false,
  icon: Icon,
  iconUrl,
  badge,
  name,
  selected = false,
  title,
  onSelect
}: {
  enterpriseProvided?: boolean;
  checkable?: boolean;
  description: string;
  disabled?: boolean;
  icon: LucideIcon;
  iconUrl?: string | undefined;
  badge?: string | undefined;
  name: string;
  selected?: boolean;
  title?: string;
  onSelect: () => void;
}) {
  return (
    <button
      type="button"
      role="option"
      aria-selected={selected}
      className={checkable ? 'is-checkable' : undefined}
      disabled={disabled}
      title={title}
      onClick={onSelect}
    >
      {iconUrl ? (
        <img src={iconUrl} alt="" width={20} height={20} />
      ) : (
        <Icon size={17} aria-hidden />
      )}
      <span>
        <b>{name}</b>
        {badge && <small>{badge}</small>}
        {description ? <small>{description}</small> : null}
      </span>
      <EnterpriseResourceMark enterprise={enterpriseProvided} />
      {checkable ? (
        <span className="agent-home-palette-check" aria-hidden>
          {selected ? <Check size={13} /> : null}
        </span>
      ) : null}
    </button>
  );
}

function capabilityPickable(
  group: AgentInputComposerCapabilityGroup,
  item: AgentInputComposerCapabilityItem
) {
  if (item.selected) return true;
  if (item.disabled || group.disabledReason) return false;
  const selected = group.items.filter((candidate) => candidate.selected).length;
  return group.limit === undefined || selected < group.limit;
}

/** Toggleable capability items, sub-grouped by provider; shared by `+` and `/`. */
function ComposerCapabilityList({
  group,
  query = '',
  maxVisible,
  onPick
}: {
  group: AgentInputComposerCapabilityGroup;
  query?: string;
  maxVisible?: number;
  onPick: (item: AgentInputComposerCapabilityItem) => void;
}) {
  const matches = group.items.filter((item) =>
    matchesComposerQuery(query, item.name, item.description, item.group)
  );
  const visible = maxVisible === undefined ? matches : matches.slice(0, maxVisible);
  const sections: Array<{ title?: string; items: AgentInputComposerCapabilityItem[] }> = [];
  for (const item of visible) {
    const section = sections.find((entry) => entry.title === item.group);
    if (section) section.items.push(item);
    else sections.push({ title: item.group, items: [item] });
  }
  const selectedCount = group.items.filter((item) => item.selected).length;
  const full = group.limit !== undefined && selectedCount >= group.limit;
  return (
    <>
      {group.disabledReason ? (
        <p className="agent-home-palette-note" role="note">
          {group.disabledReason}
        </p>
      ) : null}
      {group.error ? (
        <p className="agent-home-palette-empty" role="alert">
          {group.error}
          {group.onReload ? (
            <button type="button" className="agent-home-palette-retry" onClick={group.onReload}>
              重试
            </button>
          ) : null}
        </p>
      ) : null}
      {group.loading && !group.items.length ? (
        <p className="agent-home-palette-empty">正在加载…</p>
      ) : !matches.length && !group.error ? (
        <p className="agent-home-palette-empty">
          {query ? `没有匹配的${group.label}` : (group.emptyText ?? `暂无可用的${group.label}`)}
        </p>
      ) : (
        sections.map((section) => (
          <div
            key={section.title ?? ''}
            className="agent-home-palette-options compact"
            role="group"
            aria-label={section.title ?? group.label}
          >
            {section.title && sections.length > 1 ? <h4>{section.title}</h4> : null}
            {section.items.map((item) => (
              <ComposerPaletteOption
                key={item.id}
                checkable
                enterpriseProvided={item.enterpriseProvided}
                icon={group.icon}
                name={item.name}
                description={item.warning ?? item.description ?? ''}
                selected={item.selected}
                disabled={!capabilityPickable(group, item)}
                title={
                  full && !item.selected ? `最多选择 ${group.limit} 项${group.label}` : undefined
                }
                onSelect={() => onPick(item)}
              />
            ))}
          </div>
        ))
      )}
      {matches.length > visible.length ? (
        <p className="agent-home-palette-empty">
          另有 {matches.length - visible.length} 项，继续输入名称筛选
        </p>
      ) : null}
    </>
  );
}

function ModelBrandMark({
  label,
  logoCandidates,
  system = false
}: {
  label: string;
  logoCandidates: string[];
  system?: boolean;
}) {
  if (system) {
    return (
      <span className="agent-home-model-option-logo system" aria-hidden>
        <Sparkles size={16} />
      </span>
    );
  }

  return (
    <BrandLogoAvatar
      logo={resolveModelProviderLogo(...logoCandidates)}
      label={label}
      className="agent-home-model-option-logo"
      imgClassName="agent-home-model-option-logo-img"
      fallbackClassName="agent-home-model-option-logo-fallback"
    />
  );
}

function matchesComposerQuery(query: string, ...parts: Array<string | undefined>) {
  if (!query) return true;
  return parts
    .filter((part): part is string => Boolean(part))
    .join(' ')
    .toLocaleLowerCase()
    .includes(query);
}

function findComposerTrigger(
  value: string,
  caret = value.length,
  commands: readonly AgentInputComposerCommand[] = []
): ComposerTrigger | undefined {
  const beforeCaret = value.slice(0, caret);
  const match = beforeCaret.match(/(^|\s)([@/+])([^\s@/+]*)$/u);
  if (!match || match.index === undefined) {
    // English display names may contain spaces. Only keep recognized name prefixes
    // open, so text following an inserted /command remains an ordinary requirement.
    const named = beforeCaret.match(/(^|\s)\/([^\n/@+]+)$/u);
    if (
      !named ||
      named.index === undefined ||
      !commands.some((command) =>
        command.nameEn?.toLocaleLowerCase().startsWith(named[2].toLocaleLowerCase())
      )
    )
      return undefined;
    return { kind: 'slash', query: named[2], start: named.index + named[1].length, end: caret };
  }
  const prefixLength = match[1].length;
  return {
    kind: match[2] === '@' ? 'mention' : match[2] === '/' ? 'slash' : 'plus',
    query: match[3],
    start: match.index + prefixLength,
    end: caret
  };
}

function messageReferencePreview(content: string): string {
  const normalized = content.replace(/\s+/gu, ' ').trim();
  const characters = Array.from(normalized);
  return characters.length > 28 ? `${characters.slice(0, 28).join('')}…` : normalized;
}

function ComposerAttachmentList({
  attachments,
  onAttachmentPreview,
  onAttachmentRemove
}: {
  attachments: AgentInputComposerAttachment[];
  onAttachmentPreview?: (attachment: AgentAttachmentView) => void;
  onAttachmentRemove?: (localId: string) => void;
}) {
  const [previewing, setPreviewing] = useState<AgentInputComposerAttachment | null>(null);

  const previewImage =
    previewing?.previewUrl && isImageComposerAttachment(previewing.name, previewing.mediaType)
      ? previewing.previewUrl
      : undefined;

  function openAttachment(item: AgentInputComposerAttachment) {
    if (item.previewUrl && isImageComposerAttachment(item.name, item.mediaType)) {
      setPreviewing(item);
      return;
    }
    if (item.state === 'ready' && item.attachment) {
      onAttachmentPreview?.(item.attachment);
    }
  }

  return (
    <>
      <div className="agent-home-attachments" aria-label="本轮附件">
        {attachments.map((item) => {
          const kind = composerAttachmentKind(item.name, item.mediaType);
          const imagePreview =
            item.previewUrl && isImageComposerAttachment(item.name, item.mediaType)
              ? item.previewUrl
              : undefined;
          const Icon = composerAttachmentIcon(kind);
          const canPreview =
            Boolean(imagePreview) || (item.state === 'ready' && Boolean(item.attachment));
          return (
            <div
              key={item.localId}
              className={`agent-home-attachment is-${item.state}${imagePreview ? ' is-image' : ''}`}
              role={item.state === 'error' ? 'alert' : undefined}
              title={item.error || item.name}
              aria-label={item.error ? `${item.name}：${item.error}` : item.name}
            >
              <div className="agent-home-attachment-surface" aria-hidden>
                {imagePreview ? (
                  <img src={imagePreview} alt="" className="agent-home-attachment-thumb" />
                ) : (
                  <Icon size={18} />
                )}
                {item.state === 'uploading' ? (
                  <span className="agent-home-attachment-progress">
                    <LoaderCircle className="agent-home-spin" size={14} />
                  </span>
                ) : null}
                {item.state === 'error' ? (
                  <span className="agent-home-attachment-progress">
                    <ShieldAlert size={14} />
                  </span>
                ) : null}
              </div>
              <div className="agent-home-attachment-actions">
                {canPreview ? (
                  <button
                    type="button"
                    className="agent-home-attachment-zoom"
                    aria-label={`放大附件 ${item.name}`}
                    onClick={() => openAttachment(item)}
                  >
                    <ZoomIn size={12} aria-hidden />
                  </button>
                ) : null}
                <button
                  type="button"
                  className="agent-home-attachment-remove"
                  aria-label={`移除附件 ${item.name}`}
                  onClick={() => onAttachmentRemove?.(item.localId)}
                >
                  <X size={12} aria-hidden />
                </button>
              </div>
            </div>
          );
        })}
      </div>
      <Modal
        open={Boolean(previewImage)}
        title={previewing?.name}
        footer={null}
        centered
        overlaySize="wide"
        className="agent-home-attachment-lightbox"
        onCancel={() => setPreviewing(null)}
      >
        {previewImage ? (
          <img
            src={previewImage}
            alt={previewing?.name || ''}
            className="agent-home-attachment-lightbox-image"
          />
        ) : null}
      </Modal>
    </>
  );
}

function composerAttachmentIcon(kind: ComposerAttachmentKind): LucideIcon {
  switch (kind) {
    case 'image':
      return FileImage;
    case 'pdf':
    case 'document':
      return FileText;
    case 'spreadsheet':
      return FileSpreadsheet;
    case 'presentation':
      return Presentation;
    case 'code':
      return FileCode;
    case 'data':
      return FileJson;
    default:
      return Paperclip;
  }
}

/** Escape glass cards and application windows that clip or contain overlays. */
function ComposerPalettePortal({ children }: { children: ReactNode }) {
  const mobile = useCompactViewport();
  return mobile ? createPortal(children, document.body) : children;
}
