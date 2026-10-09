import { App, Button, Dropdown, Input, Result, Tooltip } from 'antd';
import {
  BarChart3,
  Bot,
  Bug,
  CalendarCheck,
  Check,
  ChevronLeft,
  ChevronRight,
  ClipboardList,
  Clock3,
  Copy,
  FileCode,
  FileImage,
  FileJson,
  FileSearch,
  FileSpreadsheet,
  FileText,
  Link2Off,
  MessageSquare,
  MoreHorizontal,
  Paperclip,
  Pencil,
  Pin,
  PinOff,
  Plus,
  Presentation,
  Search,
  ShieldCheck,
  Sparkles,
  Target,
  ThumbsDown,
  ThumbsUp,
  Trash2,
  TrendingUp,
  Users,
  X,
  type LucideIcon
} from 'lucide-react';
import { useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { ApiError, isAbortError, setActiveTenantScope } from '../api';
import { useCurrentUser } from '../auth';
import { splitThinkTaggedContent } from '../api/thinkTags';
import {
  useAgentCatalog,
  useAgentConversation,
  useAgentConversations,
  useAgentRuntimeConfig,
  useCreateAgentConversation,
  useCreateAgentMessage,
  useDeleteAgentConversation,
  useUpdateAgentConversation,
  useSelfModels
} from '../hooks';
import { modelhubDisplayName } from '../modelDisplay';
import {
  useAgentWorkspaces,
  type AgentProcessKind,
  type AgentProcessStep,
  type AgentProfile,
  type AgentCollaborationSnapshot,
  type AgentCollaborationStatus,
  type AgentWorkspaceResponseLanguage,
  type AgentWorkspaceSnapshot,
  type AgentWorkspaceThinkingMode,
  type AttachedContextFile,
  type ChatTurn
} from './AgentWorkspaceContext';
import type {
  AgentConversation,
  AgentMessage,
  AgentRuntimeConfig,
  AuthorizedModel,
  AuthorizedModelAuthoringView,
  ChatCompletionMessage,
  ChatCompletionRequest,
  ChatCompletionResponse,
  ChatCompletionToolCall,
  ChatCompletionToolCallDelta
} from '../api';
import './AgentPage.css';
import { AgentMessageContent } from './AgentMessageContent';
import { AgentWorkProcess } from './AgentWorkProcess';
import { selectAgentProtocol } from './agentProtocol';
import { buildAgentTraceMetadata } from './agentTrace';
import { initialStreamingMode } from './modelStreaming';
import { invokeNativeInference } from './nativeInference';
import { requestHistoryTurns } from './requestHistory';
import { fromModelMessageRole, toModelMessageRole } from './messageRole';
import {
  AgentInputComposer,
  ATTACHMENT_ONLY_MESSAGE,
  composerAttachmentKind,
  composerAttachmentPreviewUrl,
  formatAttachmentSize,
  isImageComposerAttachment,
  visibleComposerMessage,
  ComposerTaggedContent,
  extractComposerTaggedPrompt,
  type AgentInputComposerAttachment,
  type AgentInputComposerParticipant,
  type AgentInputComposerThinkingMode,
  type ComposerAttachmentKind
} from '../ui';

const DEFAULT_SYSTEM_PROMPT =
  '你是 BaseAgent 企业通用智能体，回答要直接、可执行，并优先说明调用假设和关键风险。';
const DEFAULT_USER_PROMPT = '';
const DEFAULT_AGENT_KEY = 'base_agent';
const DEFAULT_AGENT_NAME = 'BaseAgent';

export type QuickActionTone = 'blue' | 'green' | 'amber' | 'indigo';
export type QuickActionContext =
  | 'any'
  | 'first'
  | 'continue'
  | 'earlyMorning'
  | 'morning'
  | 'midday'
  | 'afternoon'
  | 'evening'
  | 'lateNight'
  | 'mondayMorning'
  | 'fridayWrapUp'
  | 'monthEnd';

export interface QuickActionPreset {
  id: string;
  title: string;
  description: string;
  prompt: string;
  icon: LucideIcon;
  tone: QuickActionTone;
  contexts: QuickActionContext[];
  priority: number;
}

const QUICK_ACTION_PRESETS: QuickActionPreset[] = [
  {
    id: 'meeting-actions',
    title: '把会议变成行动清单',
    description: '结论、待办、负责人和风险一次理清',
    prompt:
      '请帮我把这段会议内容整理成可执行的行动清单，包含关键结论、待办事项、负责人、截止时间和风险提醒。',
    icon: ClipboardList,
    tone: 'blue',
    contexts: ['any', 'continue', 'afternoon'],
    priority: 52
  },
  {
    id: 'report-draft',
    title: '写一版汇报草稿',
    description: '把零散进展收成可发出的版本',
    prompt:
      '请基于我提供的工作内容写一版汇报草稿，结构包含进展、成果、问题风险、下一步计划，语气专业但不要生硬。',
    icon: FileText,
    tone: 'green',
    contexts: ['any', 'afternoon', 'evening', 'fridayWrapUp'],
    priority: 48
  },
  {
    id: 'data-sensemaking',
    title: '看一下数据变化',
    description: '找异常、找原因，也给下一步建议',
    prompt: '请帮我分析这组数据变化，指出核心趋势、异常点、可能原因和下一步行动建议。',
    icon: BarChart3,
    tone: 'amber',
    contexts: ['any', 'midday', 'monthEnd'],
    priority: 44
  },
  {
    id: 'review-material',
    title: '帮我审一份材料',
    description: '挑出风险、模糊点和可以改好的地方',
    prompt:
      '请审阅我提供的材料，标出潜在风险、模糊表述、遗漏信息，并给出更清晰、可落地的修改建议。',
    icon: FileSearch,
    tone: 'indigo',
    contexts: ['any', 'evening', 'lateNight'],
    priority: 40
  },
  {
    id: 'weekly-kickoff',
    title: '定一下本周节奏',
    description: '目标、优先级、关键会议先排清楚',
    prompt: '请帮我制定本周工作节奏，输出本周目标、优先级、关键会议、风险点和每日推进建议。',
    icon: CalendarCheck,
    tone: 'blue',
    contexts: ['mondayMorning', 'morning'],
    priority: 70
  },
  {
    id: 'blocker-plan',
    title: '拆一个卡住的问题',
    description: '把问题拆成原因、选项和下一步',
    prompt:
      '我有一个问题推进不动，请帮我拆解：现象、可能原因、可选方案、优先动作和需要补充的信息。',
    icon: Target,
    tone: 'indigo',
    contexts: ['morning', 'afternoon', 'continue'],
    priority: 55
  },
  {
    id: 'friday-wrap',
    title: '做个周五收尾',
    description: '成果、遗留、同步对象都别漏',
    prompt: '请帮我做一份周五收尾清单，包含本周完成、待同步事项、遗留风险、下周开局动作。',
    icon: Clock3,
    tone: 'green',
    contexts: ['fridayWrapUp'],
    priority: 86
  },
  {
    id: 'handoff-note',
    title: '写一段交接说明',
    description: '让别人接手时不用重新问一遍',
    prompt: '请帮我写一段交接说明，包含背景、当前状态、已完成事项、未决问题、下一步和相关材料。',
    icon: Users,
    tone: 'blue',
    contexts: ['fridayWrapUp', 'evening'],
    priority: 74
  },
  {
    id: 'month-review',
    title: '做个月末复盘',
    description: '把成果、问题和下月重点收拢',
    prompt: '请帮我做一份月末复盘，包含本月目标完成情况、关键成果、问题复盘、数据变化和下月重点。',
    icon: TrendingUp,
    tone: 'amber',
    contexts: ['monthEnd'],
    priority: 88
  },
  {
    id: 'risk-scan',
    title: '扫一遍风险点',
    description: '人、钱、进度、合规都过一遍',
    prompt:
      '请帮我对这件事做风险扫描，从进度、资源、成本、合规、协作依赖几个角度列出风险和缓解动作。',
    icon: ShieldCheck,
    tone: 'indigo',
    contexts: ['monthEnd', 'fridayWrapUp', 'lateNight'],
    priority: 68
  },
  {
    id: 'tomorrow-plan',
    title: '先排明天三件事',
    description: '深夜不硬撑，把明天排清楚',
    prompt: '现在时间比较晚，请帮我把手头事项整理成明天最该做的三件事，并标出第一步动作。',
    icon: Clock3,
    tone: 'green',
    contexts: ['earlyMorning', 'lateNight'],
    priority: 82
  },
  {
    id: 'quick-summary',
    title: '先帮我捋一下',
    description: '把乱的内容整理成清晰脉络',
    prompt: '我会贴一段比较零散的内容，请帮我先梳理成清晰结构：背景、重点、问题、下一步。',
    icon: Sparkles,
    tone: 'blue',
    contexts: ['first', 'earlyMorning', 'lateNight'],
    priority: 60
  }
];

const THINKING_OPTIONS = [
  { value: 'off', label: '关闭', requestLabel: '关闭' },
  { value: 'low', label: '低', requestLabel: 'low' },
  { value: 'medium', label: '中', requestLabel: 'medium' },
  { value: 'high', label: '高', requestLabel: 'high' },
  { value: 'ultra', label: '超高', requestLabel: 'high' }
] as const;

type ResponseLanguage = AgentWorkspaceResponseLanguage;
type ThinkingMode = AgentWorkspaceThinkingMode;

type AgentScope = 'tenant' | 'unknown';

const DRAFT_COLLABORATION_KEY = 'draft';

interface AgentParams {
  id: string;
  debugModel: string;
  debugModelName: string;
  tenantId: string;
}

interface AgentRuntime {
  agentId: string;
  tenantAgentId: string;
  agentKey: string;
  agentName: string;
  systemPrompt: string;
  runtimeProvider: string;
}

interface AgentModelOption {
  modelCatalogId?: string;
  modelId: string;
  displayName: string;
  providerName: string;
  scope: AgentScope;
  contextLength: number;
  capabilities: string[];
  nativeProtocols?: AuthorizedModel['nativeProtocols'];
  protocolCapabilities?: AuthorizedModel['protocolCapabilities'];
}

type MessageFeedback = 'up' | 'down';

export interface AgentStudioPreviewExecutionInput {
  prompt: string;
  turnInstructions?: string[];
  /** Recent completed turns are passed explicitly; long-term memory remains a separate plugin. */
  history?: Array<{
    role: 'user' | 'agent';
    content: string;
  }>;
  signal: AbortSignal;
  onActivity?: (activity: string) => void;
  onProcess?: (steps: AgentProcessStep[]) => void;
}

export interface AgentStudioPreviewExecutionResult {
  content: string;
  requestId?: string;
  process?: AgentProcessStep[];
}

export interface AgentRuntimeExecution {
  /** The published Agent owns model selection; this value is only conversation metadata. */
  modelId: string;
  modelName: string;
  execute: (input: AgentStudioPreviewExecutionInput) => Promise<AgentStudioPreviewExecutionResult>;
}

export interface AgentPageProps {
  agentProfile?: AgentProfile;
  /** Execute employee turns through the published Agent runtime. */
  runtimeExecution?: AgentRuntimeExecution;
  /** Studio embedded preview. Existing agents may provide a real debug-runtime executor. */
  studioPreview?: {
    agentId: string;
    agentName: string;
    systemPrompt: string;
    defaultModelId?: string;
    /** Authoring models from the studio host; avoids a second full /models fetch. */
    models?: readonly AuthorizedModelAuthoringView[];
    modelsLoading?: boolean;
    embedded?: boolean;
    onModelChange?: (modelCatalogId: string) => Promise<void> | void;
    execute?: (
      input: AgentStudioPreviewExecutionInput
    ) => Promise<AgentStudioPreviewExecutionResult>;
    executionUnavailableReason?: string;
    runtimeFeatures?: {
      memory?: boolean;
      sandbox?: boolean;
    };
  };
}

interface TypewriterState {
  turnId: string;
  displayed: string;
  queued: string;
  timer: number | null;
  finalContent?: string;
  finalPatch?: Partial<ChatTurn>;
}

function parseAgentParams(params: URLSearchParams): AgentParams {
  return {
    id: params.get('id') || '',
    debugModel: params.get('debug_model') || '',
    debugModelName: params.get('debug_model_name') || '',
    tenantId: params.get('tenantId') || ''
  };
}

function runtimeConfigParams(params: AgentParams) {
  if (params.id) return { id: params.id };
  return undefined;
}

function runtimeFromConfig(
  config: AgentRuntimeConfig | undefined,
  params: AgentParams
): AgentRuntime {
  const tenantAgentId = config?.tenantAgentId || config?.agentId || params.id || DEFAULT_AGENT_KEY;
  return {
    agentId: tenantAgentId || DEFAULT_AGENT_KEY,
    tenantAgentId: tenantAgentId || DEFAULT_AGENT_KEY,
    agentKey: config?.agentKey || DEFAULT_AGENT_KEY,
    agentName: config?.agentName || DEFAULT_AGENT_NAME,
    systemPrompt: config?.systemPrompt?.trim() || DEFAULT_SYSTEM_PROMPT,
    runtimeProvider: config?.runtimeProvider || ''
  };
}

function modelFromAuthorized(model: AuthorizedModel): AgentModelOption {
  return {
    modelCatalogId: model.modelCatalogId,
    modelId: model.modelId,
    displayName: modelhubDisplayName(model),
    providerName: model.providerName,
    scope: 'tenant',
    contextLength: model.contextLength,
    capabilities: model.modelFeatures ?? [],
    nativeProtocols: model.nativeProtocols,
    protocolCapabilities: model.protocolCapabilities
  };
}

function modelFromAuthoring(model: AuthorizedModelAuthoringView): AgentModelOption {
  return {
    modelCatalogId: model.modelCatalogId,
    modelId: model.modelId,
    displayName: modelhubDisplayName(model),
    providerName: model.providerName,
    scope: 'tenant',
    contextLength: 0,
    capabilities: model.modelFeatures ?? []
  };
}

function createOptions(
  models: AuthorizedModel[] | undefined,
  params: AgentParams
): AgentModelOption[] {
  const fromApi = (models ?? []).map(modelFromAuthorized);
  if (!params.debugModel) return fromApi;
  return fromApi;
}

function createAuthoringOptions(
  models: readonly AuthorizedModelAuthoringView[] | undefined
): AgentModelOption[] {
  return (models ?? []).map(modelFromAuthoring);
}

function languageInstruction(language: ResponseLanguage) {
  switch (language) {
    case 'zh-CN':
      return '请使用简体中文回复。';
    case 'en-US':
      return 'Please respond in English.';
    case 'ja-JP':
      return '日本語で回答してください。';
    case 'auto':
      return '请自动跟随用户问题的主要语言回复。';
    default:
      return '';
  }
}

function thinkingOption(mode: ThinkingMode) {
  return THINKING_OPTIONS.find((option) => option.value === mode) ?? THINKING_OPTIONS[0];
}

function buildThinkingInstruction(mode: ThinkingMode) {
  if (mode === 'off') return '';
  const option = thinkingOption(mode);
  return `本轮已启用深度思考，推理强度为「${option.label}」。请优先保证结论可靠，必要时说明关键假设、依据和不确定性。`;
}

function requestThinking(mode: ThinkingMode) {
  if (mode === 'off') return undefined;
  return {
    type: 'enabled',
    level: mode
  };
}

function requestReasoningEffort(mode: ThinkingMode) {
  if (mode === 'off') return undefined;
  return thinkingOption(mode).requestLabel;
}

function composerThinkingMode(mode: ThinkingMode): AgentInputComposerThinkingMode {
  if (mode === 'low') return 'low';
  if (mode === 'high' || mode === 'ultra') return 'high';
  return 'standard';
}

function workspaceThinkingMode(mode: AgentInputComposerThinkingMode): ThinkingMode {
  if (mode === 'standard') return 'medium';
  return mode;
}

function buildFileInstruction(files: AttachedContextFile[]) {
  if (files.length === 0) return '';
  const blocks = files.map((file) => {
    const content = file.content.trim() || `[attachment: ${file.name}]`;
    return `文件：${file.name}\n类型：${file.mimeType || 'application/octet-stream'}\n内容：\n${content}`;
  });
  return `用户为本轮对话提供了以下文件上下文：\n\n${blocks.join('\n\n---\n\n')}`;
}

function buildSystemPrompt(
  runtime: AgentRuntime,
  responseLanguage: ResponseLanguage,
  files: AttachedContextFile[],
  thinkingMode: ThinkingMode
) {
  return [
    runtime.systemPrompt,
    languageInstruction(responseLanguage),
    buildThinkingInstruction(thinkingMode),
    buildFileInstruction(files)
  ]
    .map((part) => part.trim())
    .filter(Boolean)
    .join('\n\n');
}

function buildRequest(
  model: string,
  turns: ChatTurn[],
  prompt: string,
  runtime: AgentRuntime,
  responseLanguage: ResponseLanguage,
  files: AttachedContextFile[],
  thinkingMode: ThinkingMode
): ChatCompletionRequest {
  const history: ChatCompletionMessage[] = requestHistoryTurns(turns).map((turn) => ({
    role: toModelMessageRole(turn.role),
    content: turn.content
  }));

  const request: ChatCompletionRequest = {
    model,
    messages: [
      {
        role: 'system',
        content: buildSystemPrompt(runtime, responseLanguage, files, thinkingMode)
      },
      ...history,
      ...(prompt ? [{ role: 'user' as const, content: prompt }] : [])
    ],
    temperature: 0.7,
    top_p: 0.9,
    stream: true,
    tlaicTrace: buildAgentTraceMetadata(runtime)
  };

  const reasoningEffort = requestReasoningEffort(thinkingMode);
  const thinking = requestThinking(thinkingMode);
  if (reasoningEffort) request.reasoning_effort = reasoningEffort;
  if (thinking) request.thinking = thinking;

  return request;
}

function fileMeta(files: AttachedContextFile[]) {
  return files.map((file) => ({
    name: file.name,
    size: file.size,
    mimeType: file.mimeType,
    contentPreview: file.content.slice(0, 1200)
  }));
}

function extractContent(response: ChatCompletionResponse) {
  const parts =
    response.choices
      ?.map((choice) => choice.message?.content ?? choice.delta?.content ?? '')
      .filter(Boolean) ?? [];
  return parts.join('\n').trim();
}

function extractReasoning(response: ChatCompletionResponse) {
  const parts =
    response.choices
      ?.map((choice) => choice.message?.reasoning_content ?? choice.delta?.reasoning_content ?? '')
      .filter(Boolean) ?? [];
  return parts.join('\n').trim();
}

function extractToolCalls(response: ChatCompletionResponse): ChatCompletionToolCall[] {
  const toolCalls: ChatCompletionToolCall[] = [];
  response.choices?.forEach((choice) => {
    const messageCalls = choice.message?.tool_calls ?? [];
    const deltaCalls = choice.delta?.tool_calls ?? [];
    toolCalls.push(...messageCalls, ...deltaCalls);
    const fn = choice.message?.function_call ?? choice.delta?.function_call;
    if (fn?.name || fn?.arguments) {
      toolCalls.push({ index: 0, type: 'function', function: fn });
    }
  });
  return toolCalls;
}

function toolWorkPresentation(name: string | undefined) {
  const rawName = name?.trim() ?? '';
  const normalized = rawName.toLocaleLowerCase();

  if (/memory|recall_context|append_message|commit_session/.test(normalized)) {
    return {
      kind: 'memory' as const,
      title:
        normalized.includes('append') || normalized.includes('commit')
          ? '记住本轮内容'
          : '回忆相关内容',
      detail: '正在使用会话记忆'
    };
  }
  if (/search|query|lookup|retrieve|browse/.test(normalized)) {
    return {
      kind: 'tool_call' as const,
      title: '查找相关资料',
      detail: '正在查找回答所需的信息'
    };
  }
  if (/calendar|schedule|event/.test(normalized)) {
    return {
      kind: 'tool_call' as const,
      title: '查看相关日程',
      detail: '正在核对与问题相关的日程'
    };
  }
  if (/file|document|doc|attachment/.test(normalized)) {
    return {
      kind: 'tool_call' as const,
      title: '读取相关文件',
      detail: '正在读取回答所需的文件内容'
    };
  }

  return {
    kind: 'tool_call' as const,
    title: '使用所需工具',
    detail: '正在完成回答所需的操作'
  };
}

function requestIdFromValue(value: unknown): string | undefined {
  if (!value || typeof value !== 'object') return undefined;
  const record = value as Record<string, unknown>;
  const requestId = record.request_id ?? record.requestId;
  return typeof requestId === 'string' && requestId.trim() ? requestId.trim() : undefined;
}

function processStepsFromValue(value: unknown): AgentProcessStep[] | undefined {
  if (!value || typeof value !== 'object') return undefined;
  const record = value as Record<string, unknown>;
  const raw = record.processSteps;
  if (!Array.isArray(raw)) return undefined;
  const steps = raw
    .map((item, index): AgentProcessStep | undefined => {
      if (!item || typeof item !== 'object') return undefined;
      const step = item as Record<string, unknown>;
      const kind = typeof step.kind === 'string' ? step.kind : '';
      if (
        ![
          'reasoning',
          'memory',
          'tool_call',
          'skill_call',
          'plugin_call',
          'workflow_call',
          'artifact_call'
        ].includes(kind)
      ) {
        return undefined;
      }
      const title =
        typeof step.title === 'string' && step.title.trim() ? step.title.trim() : '执行步骤';
      const detail = typeof step.detail === 'string' ? step.detail : undefined;
      const status = ['running', 'done', 'failed'].includes(String(step.status))
        ? (step.status as AgentProcessStep['status'])
        : undefined;
      const durationMs =
        typeof step.durationMs === 'number' && Number.isFinite(step.durationMs)
          ? step.durationMs
          : undefined;
      return {
        id: typeof step.id === 'string' && step.id ? step.id : `${kind}-${index}`,
        kind: kind as AgentProcessKind,
        title,
        detail,
        status,
        durationMs
      };
    })
    .filter(Boolean) as AgentProcessStep[];
  return steps.length > 0 ? steps : undefined;
}

function shouldShowReasoningFromMeta(value: unknown) {
  if (!value || typeof value !== 'object') return true;
  const record = value as Record<string, unknown>;
  const thinkingMode = typeof record.thinkingMode === 'string' ? record.thinkingMode : '';
  return thinkingMode.trim() !== 'off';
}

function mergeReasoningStep(
  steps: AgentProcessStep[] | undefined,
  reasoning: string
): AgentProcessStep[] | undefined {
  if (!reasoning.trim()) return steps;
  const next = steps ? steps.map((step) => ({ ...step })) : [];
  const existing = next.find((step) => step.kind === 'reasoning');
  if (existing) {
    existing.title = '梳理回答思路';
    existing.detail = '已分析问题重点并组织回答';
    existing.status = existing.status === 'failed' ? existing.status : 'done';
  } else {
    next.unshift({
      id: 'reasoning',
      kind: 'reasoning',
      title: '梳理回答思路',
      detail: '已分析问题重点并组织回答',
      status: 'done'
    });
  }
  return next;
}

function trimProcessSteps(steps: AgentProcessStep[]): AgentProcessStep[] {
  return steps
    .filter((step) => step.title.trim())
    .map((step) => {
      if (step.status !== 'running') return step;
      const detail: Record<AgentProcessKind, string> = {
        reasoning: '已分析问题重点并组织回答',
        memory: '已完成本轮记忆处理',
        skill_call: '已完成所需的技能处理',
        tool_call: '已完成回答所需的信息处理',
        plugin_call: '已完成回答所需的信息处理',
        workflow_call: '已完成关联工作',
        artifact_call: '已在隔离环境中启动智能体服务'
      };
      return { ...step, detail: detail[step.kind], status: 'done' };
    });
}

function requestIdFromError(error: unknown): string | undefined {
  if (!(error instanceof ApiError)) return undefined;
  const direct = requestIdFromValue(error.body);
  if (direct) return direct;
  if (error.body && typeof error.body === 'object') {
    return requestIdFromValue((error.body as Record<string, unknown>).error);
  }
  return undefined;
}

function turnId() {
  return `${Date.now()}-${Math.random().toString(16).slice(2)}`;
}

function titleFromPrompt(prompt: string) {
  const text = prompt.replace(/\s+/g, ' ').trim();
  if (text.length <= 42) return text || '新对话';
  return text.slice(0, 42);
}

function formatConversationTime(value: string) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  const now = new Date();
  if (date.toDateString() === now.toDateString()) {
    return date.toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' });
  }
  return date.toLocaleDateString('zh-CN', { month: '2-digit', day: '2-digit' });
}

function groupTitle(value: string) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '更早';
  const today = new Date();
  const yesterday = new Date(today);
  yesterday.setDate(today.getDate() - 1);
  if (date.toDateString() === today.toDateString()) return '今天';
  if (date.toDateString() === yesterday.toDateString()) return '昨天';
  return '更早';
}

function isToday(value: string) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return false;
  return date.toDateString() === new Date().toDateString();
}

function quickActionContexts(
  hasTodayConversation: boolean,
  now = new Date()
): QuickActionContext[] {
  const hour = now.getHours();
  const day = now.getDay();
  const isMonthEnd = now.getDate() === new Date(now.getFullYear(), now.getMonth() + 1, 0).getDate();
  const contexts: QuickActionContext[] = ['any', hasTodayConversation ? 'continue' : 'first'];

  if (day === 1 && hour >= 5 && hour < 11) contexts.push('mondayMorning');
  if (day === 5 && hour >= 18 && hour < 20) contexts.push('fridayWrapUp');
  if (isMonthEnd) contexts.push('monthEnd');

  if (hour < 5) {
    contexts.push('earlyMorning', 'lateNight');
  } else if (hour < 11) {
    contexts.push('morning');
  } else if (hour < 14) {
    contexts.push('midday');
  } else if (hour < 18) {
    contexts.push('afternoon');
  } else if (hour < 22) {
    contexts.push('evening');
  } else {
    contexts.push('lateNight');
  }

  return contexts;
}

export function selectQuickActions(hasTodayConversation: boolean, now = new Date()) {
  const contexts = quickActionContexts(hasTodayConversation, now);
  const weights: Partial<Record<QuickActionContext, number>> = {
    any: 2,
    first: 8,
    continue: 8,
    earlyMorning: 22,
    morning: 18,
    midday: 16,
    afternoon: 16,
    evening: 18,
    lateNight: 22,
    mondayMorning: 50,
    fridayWrapUp: 56,
    monthEnd: 58
  };

  return QUICK_ACTION_PRESETS.map((action) => {
    const matchedContexts = action.contexts.filter((context) => contexts.includes(context));
    return {
      action,
      matchedContexts,
      score:
        action.priority + matchedContexts.reduce((sum, context) => sum + (weights[context] ?? 0), 0)
    };
  })
    .filter((item) => item.matchedContexts.length > 0)
    .sort((left, right) => {
      if (right.score !== left.score) return right.score - left.score;
      if (right.action.priority !== left.action.priority) {
        return right.action.priority - left.action.priority;
      }
      return left.action.id.localeCompare(right.action.id);
    })
    .slice(0, 4)
    .map((item) => item.action);
}

export function emptyGreeting(hasTodayConversation: boolean, now = new Date()) {
  const hour = now.getHours();
  const day = now.getDay();
  const isMonthEnd = now.getDate() === new Date(now.getFullYear(), now.getMonth() + 1, 0).getDate();
  const isMondayMorning = day === 1 && hour >= 5 && hour < 11;
  const isFridayWrapUp = day === 5 && hour >= 18 && hour < 20;

  if (hasTodayConversation) {
    if (isFridayWrapUp) return '周五收尾时间，继续把重点落一下吧';
    if (isMonthEnd) return '月末了，继续把本月事项收拢一下吧';
    if (isMondayMorning) return '周一早上好，继续把本周节奏拉起来吧';
  } else {
    if (isFridayWrapUp) return '周五傍晚了，先把哪件事收好？';
    if (isMonthEnd) return '月末最后一天，先盘点哪块？';
    if (isMondayMorning) return '周一早上好，本周从哪里开局？';
  }

  if (hasTodayConversation) {
    if (hour < 5) return '夜深了，继续把思路收一收吧';
    if (hour < 8) return '早上好，接着推进吧';
    if (hour < 11) return '上午好，继续聊聊吧';
    if (hour < 14) return '中午好，继续处理重点吧';
    if (hour < 18) return '下午好，继续把事情理清楚吧';
    if (hour < 22) return '晚上好，继续聊聊吧';
    return '夜间模式，继续收尾吧';
  }

  if (hour < 5) return '凌晨了，从哪个问题开始呢？';
  if (hour < 8) return '早上好，今天从哪里开始呢？';
  if (hour < 11) return '上午好，今天先处理什么？';
  if (hour < 14) return '中午好，要先梳理哪件事？';
  if (hour < 18) return '下午好，现在推进哪件事？';
  if (hour < 22) return '晚上好，今天还想解决什么？';
  return '夜深了，还想从哪里开始？';
}

function groupConversations(conversations: AgentConversation[]) {
  const groups: Array<{ title: string; conversations: AgentConversation[] }> = [];
  const pinned = conversations.filter((conversation) => conversation.pinned);
  if (pinned.length > 0) {
    groups.push({ title: '置顶', conversations: pinned });
  }
  for (const conversation of conversations) {
    if (conversation.pinned) continue;
    const title = groupTitle(conversation.updatedAt);
    let group = groups.find((item) => item.title === title);
    if (!group) {
      group = { title, conversations: [] };
      groups.push(group);
    }
    group.conversations.push(conversation);
  }
  return groups;
}

function collaborationKeyFromConversationId(conversationId?: string) {
  return conversationId || DRAFT_COLLABORATION_KEY;
}

function collaborationStatusFromTurns(
  turns: ChatTurn[],
  isSending: boolean
): AgentCollaborationStatus {
  if (isSending || turns.some((turn) => turn.streaming)) return 'running';
  if (turns.some((turn) => turn.failed)) return 'failed';
  return turns.length > 0 ? 'completed' : 'idle';
}

function conversationTitle(conversation?: AgentConversation) {
  return conversation?.title?.trim() || '新对话';
}

function conversationLastMessage(conversation?: AgentConversation) {
  return conversation?.lastMessage?.trim() || '';
}

function collaborationPreview(collaboration: AgentCollaborationSnapshot) {
  const lastTurn = [...collaboration.turns].reverse().find((turn) => turn.content.trim());
  if (collaboration.isSending) return '正在响应';
  if (collaboration.completedAway) return '已完成，待查看';
  if (collaboration.lastMessage) return collaboration.lastMessage;
  if (lastTurn?.content) return lastTurn.content;
  return collaboration.draftCollaboration ? '新对话草稿' : '已打开';
}

function workspaceCollaborations(workspace: AgentWorkspaceSnapshot) {
  return Object.values(workspace.collaborations).sort(
    (left, right) => right.updatedAt - left.updatedAt
  );
}

function workspaceIsRunning(workspace: AgentWorkspaceSnapshot) {
  return workspaceCollaborations(workspace).some(
    (collaboration) => collaboration.isSending || collaboration.status === 'running'
  );
}

function workspaceHasCompletedAway(workspace: AgentWorkspaceSnapshot) {
  return workspaceCollaborations(workspace).some((collaboration) => collaboration.completedAway);
}

function workspaceLastCollaboration(workspace: AgentWorkspaceSnapshot) {
  const preferred =
    workspace.collaborations[workspace.activeCollaborationKey] ||
    (workspace.lastActiveCollaborationKey
      ? workspace.collaborations[workspace.lastActiveCollaborationKey]
      : undefined);
  return preferred ?? workspaceCollaborations(workspace)[0];
}

function messageToTurn(message: AgentMessage): ChatTurn | null {
  if (message.role === 'system') return null;
  const split = message.role === 'assistant' ? splitThinkTaggedContent(message.content) : undefined;
  const content = split ? split.content.trimStart() : message.content;
  const process =
    split?.reasoning && shouldShowReasoningFromMeta(message.meta)
      ? mergeReasoningStep(processStepsFromValue(message.meta), split.reasoning)
      : processStepsFromValue(message.meta);
  return {
    id: message.id,
    role: fromModelMessageRole(message.role),
    content,
    failed: message.status === 'failed',
    requestId: requestIdFromValue(message.meta),
    process,
    attachments: filesFromMessage(message)
  };
}

function filesFromMessage(message: AgentMessage): AttachedContextFile[] | undefined {
  const files = message.meta?.files ?? [];
  if (!files.length) return undefined;
  return files.map((file, index) => ({
    id: `${message.id}:file:${index}`,
    name: file.name,
    size: file.size ?? 0,
    mimeType: file.mimeType ?? '',
    content: file.contentPreview ?? ''
  }));
}

function AgentAvatar({ label, profile }: { label: string; profile?: AgentProfile }) {
  return (
    <span
      aria-label={`${label} 头像`}
      className="agent-chat-avatar"
      style={
        profile?.accent ? ({ '--agent-avatar-accent': profile.accent } as CSSProperties) : undefined
      }
    >
      {profile?.avatarUrl ? <img src={profile.avatarUrl} alt="" /> : <Bot size={15} />}
    </span>
  );
}

function UserAvatar({ label }: { label: string }) {
  const initial = Array.from(label.trim())[0]?.toLocaleUpperCase() || '我';
  return (
    <span aria-label={`${label} 头像`} className="agent-chat-avatar agent-chat-avatar-user">
      <span aria-hidden>{initial}</span>
    </span>
  );
}

function AgentChatAttachmentCards({ items }: { items: AttachedContextFile[] }) {
  if (!items.length) return null;
  return (
    <div className="agent-chat-message-attachments" aria-label="消息附件">
      {items.map((item) => {
        const kind = composerAttachmentKind(item.name, item.mimeType);
        const Icon = chatAttachmentIcon(kind);
        const previewUrl =
          item.previewUrl && isImageComposerAttachment(item.name, item.mimeType)
            ? item.previewUrl
            : undefined;
        return (
          <div
            key={item.id}
            className={`agent-chat-message-attachment${previewUrl ? ' is-image' : ''}`}
          >
            {previewUrl ? (
              <img src={previewUrl} alt="" className="agent-chat-message-attachment-thumb" />
            ) : (
              <span className="agent-chat-message-attachment-icon" aria-hidden>
                <Icon size={16} />
              </span>
            )}
            <span>
              <b>{item.name}</b>
              <small>{formatAttachmentSize(item.size)}</small>
            </span>
          </div>
        );
      })}
    </div>
  );
}

function chatAttachmentIcon(kind: ComposerAttachmentKind): LucideIcon {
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

export default function AgentPage({
  agentProfile,
  runtimeExecution,
  studioPreview
}: AgentPageProps = {}) {
  const { message, modal } = App.useApp();
  const currentUser = useCurrentUser();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const paramSignature = searchParams.toString();
  const params = useMemo(() => {
    const parsed = parseAgentParams(searchParams);
    if (!studioPreview) return parsed;
    return {
      ...parsed,
      id: studioPreview.agentId,
      debugModel: studioPreview.defaultModelId || parsed.debugModel,
      debugModelName: parsed.debugModelName
    };
  }, [paramSignature, searchParams, studioPreview]);
  const runtimeConfigQuery = useMemo(() => runtimeConfigParams(params), [params]);
  const [tenantScopeReady, setTenantScopeReady] = useState(() => !params.tenantId);
  // Studio preview reuses the host authoring model list; never load the full
  // MaaS directory here (price + protocol-graph enrichment is unused in studio).
  const selfModels = useSelfModels({
    enabled: tenantScopeReady && !studioPreview && !runtimeExecution,
    scopeKey: params.tenantId || 'self'
  });
  const runtimeConfig = useAgentRuntimeConfig(runtimeConfigQuery, {
    enabled: tenantScopeReady && Boolean(params.id) && !studioPreview,
    staleTime: 30_000
  });
  const studioRuntimeConfig = useMemo<AgentRuntimeConfig | undefined>(() => {
    if (!studioPreview) return undefined;
    return {
      agentId: studioPreview.agentId,
      tenantAgentId: studioPreview.agentId,
      agentKey: studioPreview.agentId,
      agentName: studioPreview.agentName,
      systemPrompt: studioPreview.systemPrompt,
      runtimeProvider: 'builtin_page',
      runtimeClass: 'internal-page',
      launchMode: 'internal_route'
    };
  }, [studioPreview]);
  const resolvedRuntimeConfig = studioRuntimeConfig ?? runtimeConfig.data;
  const [collaborationSearch, setCollaborationSearch] = useState('');
  const createConversation = useCreateAgentConversation();
  const createMessage = useCreateAgentMessage();
  const updateConversation = useUpdateAgentConversation();
  const deleteConversation = useDeleteAgentConversation();
  const enabledModels = useMemo(
    () => (studioPreview ? [] : (selfModels.data ?? [])),
    [selfModels.data, studioPreview]
  );
  const modelOptions = useMemo(
    () =>
      runtimeExecution
        ? [
            {
              modelId: runtimeExecution.modelId,
              displayName: runtimeExecution.modelName,
              providerName: '',
              scope: 'tenant' as const,
              contextLength: 0,
              capabilities: []
            }
          ]
        : studioPreview
          ? createAuthoringOptions(studioPreview.models)
          : createOptions(enabledModels, params),
    [enabledModels, params, runtimeExecution, studioPreview]
  );
  const modelsLoading = runtimeExecution
    ? false
    : studioPreview
      ? Boolean(studioPreview.modelsLoading)
      : selfModels.isLoading;
  const agentRuntime = useMemo(
    () => runtimeFromConfig(resolvedRuntimeConfig, params),
    [resolvedRuntimeConfig, params]
  );
  const conversations = useAgentConversations(agentRuntime.agentId, collaborationSearch, {
    enabled: tenantScopeReady && Boolean(resolvedRuntimeConfig) && !studioPreview,
    staleTime: 10_000
  });
  const conversationGroups = useMemo(
    () => groupConversations(conversations.data ?? []),
    [conversations.data]
  );
  const conversationsById = useMemo(
    () =>
      new Map((conversations.data ?? []).map((conversation) => [conversation.id, conversation])),
    [conversations.data]
  );
  const hasTodayConversation = useMemo(
    () => (conversations.data ?? []).some((conversation) => isToday(conversation.updatedAt)),
    [conversations.data]
  );
  const threadRef = useRef<HTMLDivElement | null>(null);
  const composerInputRef = useRef<HTMLTextAreaElement | null>(null);
  const typewriterRef = useRef<TypewriterState | null>(null);
  const copyResetTimerRef = useRef<number | null>(null);
  const pageMountedRef = useRef(true);
  const agentIdentityRef = useRef(agentRuntime.agentId);
  const activeCollaborationKeyRef = useRef(DRAFT_COLLABORATION_KEY);
  // Active streaming request's abort controller. Held in a ref so unmount and
  // workspace/collaboration switches can cancel an in-flight stream instead of
  // letting it keep writing deltas into stale UI state (#10).
  const activeStreamControllerRef = useRef<AbortController | null>(null);
  const manuallyStoppedStreamsRef = useRef(new WeakSet<AbortController>());
  const agentWorkspacesRef = useRef<Record<string, AgentWorkspaceSnapshot>>({});
  const activeWorkspaceRef = useRef<AgentWorkspaceSnapshot | null>(null);
  const {
    workspaces: agentWorkspaces,
    setWorkspaces: setAgentWorkspaces,
    panelVisible: workspacePanelVisible,
    setPanelVisible: setWorkspacePanelVisible,
    panelCollapsed: workspacePanelCollapsed,
    setPanelCollapsed: setWorkspacePanelCollapsed
  } = useAgentWorkspaces();

  useEffect(() => {
    if (studioPreview?.embedded) {
      setWorkspacePanelVisible(false);
    }
  }, [setWorkspacePanelVisible, studioPreview?.embedded]);

  const [selectedModelId, setSelectedModelId] = useState(params.debugModel);
  const [responseLanguage, setResponseLanguage] = useState<ResponseLanguage>('zh-CN');
  const [attachedFiles, setAttachedFiles] = useState<AttachedContextFile[]>([]);
  const [inputValue, setInputValue] = useState(DEFAULT_USER_PROMPT);
  const [modelChanging, setModelChanging] = useState(false);
  const [thinkingMode, setThinkingMode] = useState<ThinkingMode>('medium');
  const [activeCollaborationKey, setActiveCollaborationKey] = useState(DRAFT_COLLABORATION_KEY);
  const [activeConversationId, setActiveConversationId] = useState<string>();
  const [draftCollaboration, setDraftCollaboration] = useState(false);
  const [turns, setTurns] = useState<ChatTurn[]>([]);
  const [isSending, setIsSending] = useState(false);
  const [messageFeedback, setMessageFeedback] = useState<Record<string, MessageFeedback>>({});
  const [copiedTurnId, setCopiedTurnId] = useState<string>();
  const [copiedRequestTurnId, setCopiedRequestTurnId] = useState<string>();
  const activeConversation = useAgentConversation(activeConversationId, agentRuntime.agentId, {
    enabled:
      tenantScopeReady &&
      Boolean(activeConversationId) &&
      Boolean(resolvedRuntimeConfig) &&
      !studioPreview
  });
  // Employee surface only: the conversation switcher lists enabled tenant
  // agents inline in the composer tool menu. Studio preview keeps its host
  // authoring scope and never loads the tenant agent directory.
  const tenantAgentsQuery = useAgentCatalog(undefined, {
    enabled: Boolean(runtimeExecution) && !studioPreview
  });
  const switchableAgents = useMemo(
    () =>
      (tenantAgentsQuery.data ?? [])
        .filter((agent) => (agent.tenantStatus ?? agent.status) === 'enabled')
        .map((agent) => ({
          id: agent.id,
          name: agent.name,
          description: agent.subtitle || agent.description
        })),
    [tenantAgentsQuery.data]
  );

  useEffect(() => {
    if (!params.tenantId) {
      setTenantScopeReady(true);
      return undefined;
    }

    setActiveTenantScope(params.tenantId);
    setTenantScopeReady(true);
    return () => setActiveTenantScope(null);
  }, [params.tenantId]);

  useEffect(() => {
    agentWorkspacesRef.current = agentWorkspaces;
  }, [agentWorkspaces]);

  useEffect(() => {
    activeCollaborationKeyRef.current = activeCollaborationKey;
  }, [activeCollaborationKey]);

  useEffect(() => {
    if (agentIdentityRef.current === agentRuntime.agentId) return;
    // Switching the active agent invalidates any in-flight stream from the
    // previous workspace — cancel it before restoring the new workspace.
    activeStreamControllerRef.current?.abort();
    const previous = flushWorkspaceTypewriter(activeWorkspaceRef.current);
    if (previous?.agentId) {
      setAgentWorkspaces((current) => ({ ...current, [previous.agentId]: previous }));
    }

    const nextWorkspace = agentWorkspacesRef.current[agentRuntime.agentId];
    agentIdentityRef.current = agentRuntime.agentId;
    clearTypewriter();
    restoreWorkspace(nextWorkspace);

    setCollaborationSearch('');
  }, [agentRuntime.agentId]);

  useEffect(() => {
    activeWorkspaceRef.current = createActiveWorkspaceSnapshot();
  });

  useEffect(() => {
    setSelectedModelId((current) => {
      if (params.debugModel && modelOptions.some((model) => model.modelId === params.debugModel)) {
        return params.debugModel;
      }
      if (current && modelOptions.some((model) => model.modelId === current)) return current;
      // Studio preview mirrors left-panel config: never invent a model when none is selected.
      if (studioPreview?.embedded && !studioPreview.defaultModelId) {
        return '';
      }
      return modelOptions[0]?.modelId || '';
    });
  }, [modelOptions, params.debugModel, studioPreview?.defaultModelId, studioPreview?.embedded]);

  useEffect(() => {
    if (activeConversationId || draftCollaboration) return;
    const first = conversations.data?.[0];
    if (first) {
      const collaborationKey = collaborationKeyFromConversationId(first.id);
      activeCollaborationKeyRef.current = collaborationKey;
      setActiveCollaborationKey(collaborationKey);
      setActiveConversationId(first.id);
    }
  }, [activeConversationId, conversations.data, draftCollaboration]);

  useEffect(() => {
    if (!activeConversationId || isSending) return;
    if (turns.length > 0) return;
    if (!activeConversation.data) return;
    setTurns(activeConversation.data.messages.map(messageToTurn).filter(Boolean) as ChatTurn[]);
  }, [activeConversation.data, activeConversationId, isSending, turns.length]);

  useEffect(() => {
    threadRef.current?.scrollTo({
      top: threadRef.current.scrollHeight,
      behavior: 'smooth'
    });
  }, [turns, isSending]);

  const hasConversation = turns.length > 0 || isSending;
  const emptyTitle = emptyGreeting(hasTodayConversation);
  const quickActions = selectQuickActions(hasTodayConversation);
  const agentDisplayName = agentRuntime.agentName || DEFAULT_AGENT_NAME;
  const selectedModelOption = useMemo(
    () => modelOptions.find((option) => option.modelId === selectedModelId),
    [modelOptions, selectedModelId]
  );
  const composerModelId = selectedModelOption?.modelCatalogId || selectedModelId || 'auto';
  const composerAttachments = useMemo<AgentInputComposerAttachment[]>(
    () =>
      attachedFiles.map((file) => ({
        localId: file.id,
        name: file.name,
        mediaType: file.mimeType,
        sizeBytes: file.size,
        state: 'ready',
        previewUrl: file.previewUrl
      })),
    [attachedFiles]
  );
  const selectedComposerParticipants = useMemo<AgentInputComposerParticipant[]>(() => {
    if (!runtimeExecution || studioPreview) return [];
    const active = switchableAgents.find((agent) => agent.id === params.id);
    return active ? [{ ...active, kind: 'agent' }] : [];
  }, [params.id, runtimeExecution, studioPreview, switchableAgents]);
  const activeWorkspaceView = createActiveWorkspaceSnapshot();
  const openAgentWorkspaces = [
    activeWorkspaceView,
    ...Object.values(agentWorkspaces)
      .filter((workspace) => workspace.agentId !== agentRuntime.agentId)
      .sort((left, right) => right.updatedAt - left.updatedAt)
  ];

  if (!params.id) {
    return (
      <main className="agent-chat-page agent-chat-page-empty">
        <Result
          icon={<Link2Off size={32} aria-hidden />}
          title="智能体链接不完整"
          subTitle="请从智能体目录重新打开。"
        />
      </main>
    );
  }

  function createCurrentCollaborationSnapshot(): AgentCollaborationSnapshot {
    const conversation = activeConversationId
      ? conversationsById.get(activeConversationId)
      : undefined;
    const updatedAt = Date.now();
    return {
      collaborationKey: activeCollaborationKey,
      turns,
      inputValue,
      selectedModelId,
      responseLanguage,
      attachedFiles,
      activeConversationId,
      draftCollaboration,
      thinkingMode,
      isSending,
      status: collaborationStatusFromTurns(turns, isSending),
      title: draftCollaboration ? '新对话' : conversationTitle(conversation),
      lastMessage: conversationLastMessage(conversation),
      updatedAt
    };
  }

  function mergeCurrentCollaborationIntoWorkspace(
    base: AgentWorkspaceSnapshot | undefined,
    collaboration: AgentCollaborationSnapshot
  ): AgentWorkspaceSnapshot {
    const collaborations = {
      ...(base?.collaborations ?? {}),
      [collaboration.collaborationKey]: collaboration
    };
    return {
      agentId: agentRuntime.agentId,
      agentName: agentDisplayName,
      agentProfile,
      activeCollaborationKey: collaboration.collaborationKey,
      lastActiveCollaborationKey: collaboration.collaborationKey,
      collaborations,
      updatedAt: Date.now()
    };
  }

  function createActiveWorkspaceSnapshot(): AgentWorkspaceSnapshot {
    return mergeCurrentCollaborationIntoWorkspace(
      agentWorkspacesRef.current[agentRuntime.agentId],
      createCurrentCollaborationSnapshot()
    );
  }

  function flushCollaborationTypewriter(
    collaboration: AgentCollaborationSnapshot
  ): AgentCollaborationSnapshot {
    const state = typewriterRef.current;
    if (!state || agentIdentityRef.current !== agentRuntime.agentId) return collaboration;
    if (activeCollaborationKeyRef.current !== collaboration.collaborationKey) return collaboration;
    const content = state.finalContent ?? `${state.displayed}${state.queued}`;
    if (!content) return collaboration;
    return {
      ...collaboration,
      turns: collaboration.turns.map((turn) =>
        turn.id === state.turnId ? { ...turn, ...(state.finalPatch ?? {}), content } : turn
      )
    };
  }

  function flushWorkspaceTypewriter(
    snapshot: AgentWorkspaceSnapshot | null
  ): AgentWorkspaceSnapshot | null {
    const state = typewriterRef.current;
    if (!snapshot || !state) return snapshot;
    const collaboration = snapshot.collaborations[snapshot.activeCollaborationKey];
    if (!collaboration) return snapshot;
    const content = state.finalContent ?? `${state.displayed}${state.queued}`;
    if (!content) return snapshot;
    return {
      ...snapshot,
      collaborations: {
        ...snapshot.collaborations,
        [collaboration.collaborationKey]: {
          ...collaboration,
          turns: collaboration.turns.map((turn) =>
            turn.id === state.turnId ? { ...turn, ...(state.finalPatch ?? {}), content } : turn
          )
        }
      }
    };
  }

  function createFlushedActiveWorkspaceSnapshot(): AgentWorkspaceSnapshot {
    return mergeCurrentCollaborationIntoWorkspace(
      agentWorkspacesRef.current[agentRuntime.agentId],
      flushCollaborationTypewriter(createCurrentCollaborationSnapshot())
    );
  }

  function collaborationFallback(
    agentId: string,
    collaborationKey: string
  ): AgentCollaborationSnapshot {
    const current = createCurrentCollaborationSnapshot();
    const isSameAgent = agentId === agentRuntime.agentId;
    return {
      ...current,
      collaborationKey,
      turns: [],
      inputValue: '',
      attachedFiles: [],
      activeConversationId:
        collaborationKey === DRAFT_COLLABORATION_KEY ? undefined : collaborationKey,
      draftCollaboration: collaborationKey === DRAFT_COLLABORATION_KEY,
      isSending: false,
      status: 'idle',
      completedAway: false,
      title:
        collaborationKey === DRAFT_COLLABORATION_KEY
          ? '新对话'
          : conversationTitle(conversationsById.get(collaborationKey)),
      lastMessage:
        collaborationKey === DRAFT_COLLABORATION_KEY
          ? ''
          : conversationLastMessage(conversationsById.get(collaborationKey)),
      updatedAt: Date.now(),
      ...(isSameAgent ? {} : { responseLanguage, thinkingMode })
    };
  }

  function workspaceFallback(agentId: string): AgentWorkspaceSnapshot {
    const collaboration = collaborationFallback(agentId, DRAFT_COLLABORATION_KEY);
    return {
      agentId,
      agentName: agentId === agentRuntime.agentId ? agentDisplayName : '智能体',
      agentProfile: agentId === agentRuntime.agentId ? agentProfile : undefined,
      activeCollaborationKey: DRAFT_COLLABORATION_KEY,
      lastActiveCollaborationKey: DRAFT_COLLABORATION_KEY,
      collaborations: { [DRAFT_COLLABORATION_KEY]: collaboration },
      updatedAt: Date.now()
    };
  }

  function updateWorkspaceSnapshot(
    agentId: string,
    updater: (workspace: AgentWorkspaceSnapshot) => AgentWorkspaceSnapshot
  ) {
    setAgentWorkspaces((current) => {
      const base = current[agentId] ?? workspaceFallback(agentId);
      const next = updater(base);
      const updated = {
        ...next,
        updatedAt: Date.now()
      };
      return {
        ...current,
        [agentId]: updated
      };
    });
  }

  function updateCollaborationSnapshot(
    agentId: string,
    collaborationKey: string,
    updater: (collaboration: AgentCollaborationSnapshot) => AgentCollaborationSnapshot
  ) {
    updateWorkspaceSnapshot(agentId, (workspace) => {
      const base =
        workspace.collaborations[collaborationKey] ??
        collaborationFallback(agentId, collaborationKey);
      const nextCollaboration = {
        ...updater(base),
        collaborationKey,
        updatedAt: Date.now()
      };
      return {
        ...workspace,
        activeCollaborationKey:
          workspace.activeCollaborationKey === base.collaborationKey
            ? nextCollaboration.collaborationKey
            : workspace.activeCollaborationKey,
        collaborations: {
          ...workspace.collaborations,
          [nextCollaboration.collaborationKey]: nextCollaboration
        }
      };
    });
  }

  function saveActiveCollaborationSnapshot() {
    const snapshot = createFlushedActiveWorkspaceSnapshot();
    agentWorkspacesRef.current = {
      ...agentWorkspacesRef.current,
      [agentRuntime.agentId]: snapshot
    };
    setAgentWorkspaces((current) => ({
      ...current,
      [agentRuntime.agentId]: snapshot
    }));
  }

  function restoreCollaboration(collaboration: AgentCollaborationSnapshot) {
    activeCollaborationKeyRef.current = collaboration.collaborationKey;
    setActiveCollaborationKey(collaboration.collaborationKey);
    setActiveConversationId(collaboration.activeConversationId);
    setDraftCollaboration(collaboration.draftCollaboration);
    setTurns(collaboration.turns);
    setInputValue(collaboration.inputValue);
    setAttachedFiles(collaboration.attachedFiles);
    setSelectedModelId(collaboration.selectedModelId);
    setResponseLanguage(collaboration.responseLanguage);
    setThinkingMode(collaboration.thinkingMode);
    setIsSending(collaboration.isSending);
    if (collaboration.completedAway) {
      updateCollaborationSnapshot(
        agentRuntime.agentId,
        collaboration.collaborationKey,
        (current) => ({
          ...current,
          completedAway: false
        })
      );
    }
  }

  function restoreWorkspace(workspace?: AgentWorkspaceSnapshot) {
    const collaborationKey =
      workspace?.lastActiveCollaborationKey ||
      workspace?.activeCollaborationKey ||
      workspaceCollaborations(workspace ?? workspaceFallback(agentRuntime.agentId))[0]
        ?.collaborationKey ||
      DRAFT_COLLABORATION_KEY;
    const collaboration =
      workspace?.collaborations[collaborationKey] ??
      workspaceCollaborations(workspace ?? workspaceFallback(agentRuntime.agentId))[0] ??
      collaborationFallback(agentRuntime.agentId, DRAFT_COLLABORATION_KEY);
    restoreCollaboration(collaboration);
  }

  function updateTurnsForCollaboration(
    agentId: string,
    collaborationKey: string,
    updater: (items: ChatTurn[]) => ChatTurn[]
  ) {
    if (
      pageMountedRef.current &&
      agentIdentityRef.current === agentId &&
      activeCollaborationKeyRef.current === collaborationKey
    ) {
      setTurns(updater);
      return;
    }
    updateCollaborationSnapshot(agentId, collaborationKey, (collaboration) => {
      const nextTurns = updater(collaboration.turns);
      return {
        ...collaboration,
        turns: nextTurns,
        status: collaborationStatusFromTurns(nextTurns, collaboration.isSending)
      };
    });
  }

  function setSendingForCollaboration(agentId: string, collaborationKey: string, sending: boolean) {
    if (
      pageMountedRef.current &&
      agentIdentityRef.current === agentId &&
      activeCollaborationKeyRef.current === collaborationKey
    ) {
      setIsSending(sending);
      return;
    }
    updateCollaborationSnapshot(agentId, collaborationKey, (collaboration) => ({
      ...collaboration,
      isSending: sending,
      status: collaborationStatusFromTurns(collaboration.turns, sending)
    }));
  }

  function setConversationForCollaboration(
    agentId: string,
    oldCollaborationKey: string,
    conversationId: string | undefined,
    draft: boolean
  ) {
    const nextCollaborationKey = collaborationKeyFromConversationId(conversationId);
    if (
      pageMountedRef.current &&
      agentIdentityRef.current === agentId &&
      activeCollaborationKeyRef.current === oldCollaborationKey
    ) {
      activeCollaborationKeyRef.current = nextCollaborationKey;
      setActiveCollaborationKey(nextCollaborationKey);
      setActiveConversationId(conversationId);
      setDraftCollaboration(draft);
    }
    updateWorkspaceSnapshot(agentId, (workspace) => {
      const base =
        workspace.collaborations[oldCollaborationKey] ??
        collaborationFallback(agentId, oldCollaborationKey);
      const nextCollaboration: AgentCollaborationSnapshot = {
        ...base,
        collaborationKey: nextCollaborationKey,
        activeConversationId: conversationId,
        draftCollaboration: draft,
        title: draft ? '新对话' : base.title,
        updatedAt: Date.now()
      };
      const collaborations = { ...workspace.collaborations };
      delete collaborations[oldCollaborationKey];
      collaborations[nextCollaborationKey] = nextCollaboration;
      return {
        ...workspace,
        activeCollaborationKey: nextCollaborationKey,
        lastActiveCollaborationKey: nextCollaborationKey,
        collaborations
      };
    });
    return nextCollaborationKey;
  }

  function setAttachedFilesForCollaboration(
    agentId: string,
    collaborationKey: string,
    files: AttachedContextFile[]
  ) {
    if (
      pageMountedRef.current &&
      agentIdentityRef.current === agentId &&
      activeCollaborationKeyRef.current === collaborationKey
    ) {
      setAttachedFiles(files);
      return;
    }
    updateCollaborationSnapshot(agentId, collaborationKey, (collaboration) => ({
      ...collaboration,
      attachedFiles: files
    }));
  }

  function completeTurnForCollaboration(
    agentId: string,
    collaborationKey: string,
    turnIdValue: string,
    content: string,
    patch: Partial<ChatTurn> = {}
  ) {
    const isActiveCollaboration =
      pageMountedRef.current &&
      agentIdentityRef.current === agentId &&
      activeCollaborationKeyRef.current === collaborationKey;
    if (isActiveCollaboration) {
      completeTypewriterTurn(turnIdValue, content, patch);
      return;
    }
    updateCollaborationSnapshot(agentId, collaborationKey, (collaboration) => {
      const nextTurns = collaboration.turns.map((turn) =>
        turn.id === turnIdValue ? { ...turn, ...patch, content } : turn
      );
      return {
        ...collaboration,
        turns: nextTurns,
        status: patch.failed ? 'failed' : 'completed',
        completedAway: !patch.failed,
        lastMessage: content
      };
    });
  }

  function activateWorkspace(agentId: string) {
    if (!agentId || agentId === agentRuntime.agentId) return;
    saveActiveCollaborationSnapshot();
    const nextParams = new URLSearchParams();
    nextParams.set('id', agentId);
    if (params.tenantId) nextParams.set('tenantId', params.tenantId);
    navigate(`/agent?${nextParams.toString()}`);
  }

  function clearTypewriter() {
    const state = typewriterRef.current;
    if (state?.timer) {
      window.clearInterval(state.timer);
    }
    typewriterRef.current = null;
  }

  function startTypewriter(turnIdValue: string) {
    clearTypewriter();
    typewriterRef.current = {
      turnId: turnIdValue,
      displayed: '',
      queued: '',
      timer: null
    };
  }

  function scheduleTypewriter() {
    const state = typewriterRef.current;
    if (!state || state.timer) return;
    state.timer = window.setInterval(() => {
      const current = typewriterRef.current;
      if (!current) return;
      if (!current.queued) {
        if (current.finalContent !== undefined) {
          const { finalContent, finalPatch = {}, turnId: currentTurnId } = current;
          if (current.timer) window.clearInterval(current.timer);
          typewriterRef.current = null;
          setTurns((items) =>
            items.map((turn) =>
              turn.id === currentTurnId ? { ...turn, ...finalPatch, content: finalContent } : turn
            )
          );
          return;
        }
        if (current.timer) window.clearInterval(current.timer);
        current.timer = null;
        return;
      }

      const chunkSize = current.queued.length > 72 ? 6 : current.queued.length > 24 ? 3 : 1;
      const nextChunk = current.queued.slice(0, chunkSize);
      current.queued = current.queued.slice(nextChunk.length);
      current.displayed += nextChunk;
      setTurns((items) =>
        items.map((turn) =>
          turn.id === current.turnId ? { ...turn, content: current.displayed } : turn
        )
      );
    }, 18);
  }

  function appendTypewriterDelta(turnIdValue: string, delta: string) {
    if (!delta) return;
    let state = typewriterRef.current;
    if (!state || state.turnId !== turnIdValue) {
      startTypewriter(turnIdValue);
      state = typewriterRef.current;
    }
    if (!state) return;
    state.queued += delta;
    scheduleTypewriter();
  }

  function completeTypewriterTurn(
    turnIdValue: string,
    content: string,
    patch: Partial<ChatTurn> = {}
  ) {
    const state = typewriterRef.current;
    if (state?.turnId === turnIdValue) {
      if (!content.startsWith(state.displayed)) {
        if (state.timer) window.clearInterval(state.timer);
        typewriterRef.current = null;
        setTurns((items) =>
          items.map((turn) => (turn.id === turnIdValue ? { ...turn, ...patch, content } : turn))
        );
        return;
      }
      state.queued = content.slice(state.displayed.length);
      state.finalContent = content;
      state.finalPatch = patch;
      scheduleTypewriter();
      return;
    }
    setTurns((items) =>
      items.map((turn) => (turn.id === turnIdValue ? { ...turn, ...patch, content } : turn))
    );
  }

  useEffect(() => {
    pageMountedRef.current = true;
    return () => {
      pageMountedRef.current = false;
      // Cancel any in-flight stream so it stops writing deltas into a
      // component that is no longer mounted.
      activeStreamControllerRef.current?.abort();
      const snapshot = flushWorkspaceTypewriter(activeWorkspaceRef.current);
      if (snapshot?.agentId) {
        setAgentWorkspaces((current) => ({
          ...current,
          [snapshot.agentId]: snapshot
        }));
      }
      clearTypewriter();
    };
  }, [setAgentWorkspaces]);

  useEffect(
    () => () => {
      if (copyResetTimerRef.current) {
        window.clearTimeout(copyResetTimerRef.current);
      }
    },
    []
  );

  function startNewCollaboration() {
    saveActiveCollaborationSnapshot();
    clearTypewriter();
    const workspace = agentWorkspacesRef.current[agentRuntime.agentId];
    const draft = workspace?.collaborations[DRAFT_COLLABORATION_KEY];
    if (draft) {
      restoreCollaboration({ ...draft, completedAway: false });
      return;
    }
    restoreCollaboration(collaborationFallback(agentRuntime.agentId, DRAFT_COLLABORATION_KEY));
  }

  function selectCollaboration(collaborationId: string) {
    saveActiveCollaborationSnapshot();
    clearTypewriter();
    const collaborationKey = collaborationKeyFromConversationId(collaborationId);
    const workspace = agentWorkspacesRef.current[agentRuntime.agentId];
    const cached = workspace?.collaborations[collaborationKey];
    if (cached) {
      restoreCollaboration({ ...cached, completedAway: false });
      return;
    }
    restoreCollaboration(collaborationFallback(agentRuntime.agentId, collaborationKey));
  }

  function patchCachedCollaboration(
    conversationId: string,
    patch: Partial<Pick<AgentCollaborationSnapshot, 'title' | 'lastMessage'>>
  ) {
    const workspace = agentWorkspacesRef.current[agentRuntime.agentId];
    if (!workspace?.collaborations[conversationId]) return;
    const nextWorkspace: AgentWorkspaceSnapshot = {
      ...workspace,
      collaborations: {
        ...workspace.collaborations,
        [conversationId]: {
          ...workspace.collaborations[conversationId],
          ...patch,
          updatedAt: Date.now()
        }
      },
      updatedAt: Date.now()
    };
    agentWorkspacesRef.current = {
      ...agentWorkspacesRef.current,
      [agentRuntime.agentId]: nextWorkspace
    };
    setAgentWorkspaces((current) => ({
      ...current,
      [agentRuntime.agentId]: nextWorkspace
    }));
  }

  function removeCachedCollaboration(conversationId: string) {
    const workspace = agentWorkspacesRef.current[agentRuntime.agentId];
    if (!workspace?.collaborations[conversationId]) return;
    const collaborations = { ...workspace.collaborations };
    delete collaborations[conversationId];
    const nextActiveCollaborationKey =
      workspace.activeCollaborationKey === conversationId
        ? DRAFT_COLLABORATION_KEY
        : workspace.activeCollaborationKey;
    const nextWorkspace: AgentWorkspaceSnapshot = {
      ...workspace,
      activeCollaborationKey: nextActiveCollaborationKey,
      lastActiveCollaborationKey:
        workspace.lastActiveCollaborationKey === conversationId
          ? nextActiveCollaborationKey
          : workspace.lastActiveCollaborationKey,
      collaborations,
      updatedAt: Date.now()
    };
    agentWorkspacesRef.current = {
      ...agentWorkspacesRef.current,
      [agentRuntime.agentId]: nextWorkspace
    };
    setAgentWorkspaces((current) => ({
      ...current,
      [agentRuntime.agentId]: nextWorkspace
    }));
  }

  function openRenameCollaboration(collaboration: AgentConversation) {
    let nextTitle = collaboration.title.trim();
    modal.confirm({
      title: '重命名会话',
      content: (
        <Input
          autoFocus
          defaultValue={collaboration.title}
          maxLength={42}
          placeholder="输入新的会话名称"
          onChange={(event) => {
            nextTitle = event.target.value;
          }}
        />
      ),
      okText: '保存',
      cancelText: '取消',
      onOk: async () => {
        const title = nextTitle.trim();
        if (!title) {
          void message.warning('会话名称不能为空');
          throw new Error('empty title');
        }
        try {
          const updated = await updateConversation.mutateAsync({
            id: collaboration.id,
            agentID: agentRuntime.agentId,
            body: { title }
          });
          patchCachedCollaboration(updated.id, { title: updated.title });
          void message.success('已重命名');
        } catch (error) {
          const detail = error instanceof ApiError ? error.message : '重命名失败';
          void message.error(detail);
          throw error;
        }
      }
    });
  }

  async function togglePinCollaboration(collaboration: AgentConversation) {
    try {
      await updateConversation.mutateAsync({
        id: collaboration.id,
        agentID: agentRuntime.agentId,
        body: { pinned: !collaboration.pinned }
      });
      void message.success(collaboration.pinned ? '已取消置顶' : '已置顶');
    } catch (error) {
      const detail = error instanceof ApiError ? error.message : '更新置顶状态失败';
      void message.error(detail);
    }
  }

  function confirmDeleteCollaboration(collaboration: AgentConversation) {
    modal.confirm({
      title: '删除这个会话？',
      content: '删除后协作消息记录将不可恢复。',
      okText: '删除',
      okButtonProps: { danger: true },
      cancelText: '取消',
      onOk: async () => {
        try {
          await deleteConversation.mutateAsync({
            id: collaboration.id,
            agentID: agentRuntime.agentId
          });
          removeCachedCollaboration(collaboration.id);
          if (activeConversationId === collaboration.id) {
            clearTypewriter();
            const nextConversation = (conversations.data ?? []).find(
              (item) => item.id !== collaboration.id
            );
            if (nextConversation) {
              const cached =
                agentWorkspacesRef.current[agentRuntime.agentId]?.collaborations[
                  nextConversation.id
                ];
              restoreCollaboration(
                cached
                  ? { ...cached, completedAway: false }
                  : collaborationFallback(agentRuntime.agentId, nextConversation.id)
              );
            } else {
              restoreCollaboration(
                collaborationFallback(agentRuntime.agentId, DRAFT_COLLABORATION_KEY)
              );
            }
          }
          void message.success('已删除');
        } catch (error) {
          const detail = error instanceof ApiError ? error.message : '删除失败';
          void message.error(detail);
          throw error;
        }
      }
    });
  }

  async function attachContextFiles(files: File[]) {
    if (files.length === 0) return;

    const nextFiles: AttachedContextFile[] = [];
    for (const file of files) {
      try {
        const image = isImageComposerAttachment(file.name, file.type);
        const content = image ? `[image attachment: ${file.name}]` : await file.text();
        nextFiles.push({
          id: `${file.name}-${file.lastModified}-${file.size}`,
          name: file.name,
          size: file.size,
          mimeType: file.type || (image ? 'image/png' : 'application/octet-stream'),
          content,
          previewUrl: composerAttachmentPreviewUrl(file)
        });
      } catch {
        void message.warning(`${file.name} 读取失败，已跳过`);
      }
    }
    if (nextFiles.length === 0) return;
    setAttachedFiles((current) => [...current, ...nextFiles]);
  }

  function removeAttachedFile(fileId: string) {
    setAttachedFiles((current) => current.filter((file) => file.id !== fileId));
  }

  function applyQuickAction(prompt: string) {
    setInputValue(prompt);
    window.setTimeout(() => {
      composerInputRef.current?.focus();
    }, 0);
  }

  function stopStudioDebug() {
    const controller = activeStreamControllerRef.current;
    if (!controller || controller.signal.aborted) return;
    manuallyStoppedStreamsRef.current.add(controller);
    controller.abort();
  }

  async function selectModelOption(model: AgentModelOption) {
    if (modelChanging) return;
    if (studioPreview?.embedded && studioPreview.onModelChange) {
      if (!model.modelCatalogId) {
        void message.error('当前模型缺少目录标识，无法写回草稿配置');
        return;
      }
      setModelChanging(true);
      try {
        await studioPreview.onModelChange(model.modelCatalogId);
        setSelectedModelId(model.modelId);
      } catch {
        return;
      } finally {
        setModelChanging(false);
      }
      return;
    }
    setSelectedModelId(model.modelId);
  }

  function selectComposerModel(modelId: string) {
    if (modelId === 'auto') {
      void message.info('此智能体需要指定模型');
      return;
    }
    const model = modelOptions.find(
      (option) => option.modelCatalogId === modelId || option.modelId === modelId
    );
    if (model) void selectModelOption(model);
  }

  function selectComposerParticipants(participants: AgentInputComposerParticipant[]) {
    const target = participants.find((participant) => participant.id !== params.id);
    if (target) activateWorkspace(target.id);
  }

  async function copyTurnContent(turn: ChatTurn) {
    if (!turn.content.trim()) return;
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(turn.content);
      } else {
        const textarea = document.createElement('textarea');
        textarea.value = turn.content;
        textarea.style.position = 'fixed';
        textarea.style.opacity = '0';
        document.body.appendChild(textarea);
        textarea.select();
        document.execCommand('copy');
        textarea.remove();
      }
      setCopiedTurnId(turn.id);
      setCopiedRequestTurnId(undefined);
      if (copyResetTimerRef.current) window.clearTimeout(copyResetTimerRef.current);
      copyResetTimerRef.current = window.setTimeout(() => setCopiedTurnId(undefined), 1400);
      void message.success('已复制');
    } catch {
      void message.error('复制失败');
    }
  }

  async function copyTurnRequestId(turn: ChatTurn) {
    if (!turn.requestId) return;
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(turn.requestId);
      } else {
        const textarea = document.createElement('textarea');
        textarea.value = turn.requestId;
        textarea.style.position = 'fixed';
        textarea.style.opacity = '0';
        document.body.appendChild(textarea);
        textarea.select();
        document.execCommand('copy');
        textarea.remove();
      }
      setCopiedRequestTurnId(turn.id);
      setCopiedTurnId(undefined);
      if (copyResetTimerRef.current) window.clearTimeout(copyResetTimerRef.current);
      copyResetTimerRef.current = window.setTimeout(() => setCopiedRequestTurnId(undefined), 1400);
      void message.success('已复制 request-id');
    } catch {
      void message.error('复制失败');
    }
  }

  function toggleMessageFeedback(turnIdValue: string, feedback: MessageFeedback) {
    setMessageFeedback((current) => {
      const next = { ...current };
      if (next[turnIdValue] === feedback) {
        delete next[turnIdValue];
      } else {
        next[turnIdValue] = feedback;
      }
      return next;
    });
  }

  async function sendMessage() {
    const typedPrompt = inputValue.trim();
    const submittedFiles = attachedFiles;
    const prompt = typedPrompt || (submittedFiles.length ? ATTACHMENT_ONLY_MESSAGE : '');
    if (
      !prompt ||
      !selectedModelId ||
      isSending ||
      !resolvedRuntimeConfig ||
      studioPreview?.executionUnavailableReason
    ) {
      return;
    }

    const workspaceKey = agentRuntime.agentId;
    let streamCollaborationKey = activeCollaborationKey;
    let conversationId = activeConversationId;
    // Cancel any in-flight stream from a previous send before starting a new
    // one. A new message supersedes the old stream; letting both run would
    // interleave deltas into the wrong turn.
    activeStreamControllerRef.current?.abort();
    const streamController = new AbortController();
    activeStreamControllerRef.current = streamController;
    const selectedModel = modelOptions.find((option) => option.modelId === selectedModelId);
    if (!selectedModel) {
      activeStreamControllerRef.current = null;
      void message.error(studioPreview?.embedded ? '请先在左侧配置中选择模型' : '请选择可用模型');
      return;
    }
    const runtimeExecute = studioPreview?.execute ?? runtimeExecution?.execute;
    const agentProtocol = runtimeExecute ? undefined : selectAgentProtocol(selectedModel);
    if (!runtimeExecute && !agentProtocol) {
      activeStreamControllerRef.current = null;
      void message.error('当前模型没有可用的原生生成协议');
      return;
    }
    const persistConversation = !studioPreview;
    const requestMeta = {
      mode: 'agent',
      agentId: agentRuntime.agentId,
      tenantAgentId: agentRuntime.tenantAgentId,
      agentKey: agentRuntime.agentKey,
      agentName: agentRuntime.agentName,
      runtimeProvider: agentRuntime.runtimeProvider,
      responseLanguage: responseLanguage,
      thinkingMode: thinkingMode,
      files: fileMeta(submittedFiles)
    };
    const body = buildRequest(
      selectedModelId,
      turns,
      prompt,
      agentRuntime,
      responseLanguage,
      submittedFiles,
      thinkingMode
    );
    body.stream = initialStreamingMode(selectedModel);
    const startedAt = performance.now();
    const userTurnId = turnId();
    const agentTurnId = turnId();
    let streamedContent = '';
    let streamedReasoning = '';
    let gatewayRequestId: string | undefined;
    let processSteps: AgentProcessStep[] = [];
    const shouldShowReasoning = thinkingMode !== 'off';
    setSendingForCollaboration(workspaceKey, streamCollaborationKey, true);
    setInputValue('');
    setAttachedFilesForCollaboration(workspaceKey, streamCollaborationKey, []);
    updateTurnsForCollaboration(workspaceKey, streamCollaborationKey, (current) => [
      ...current,
      { id: userTurnId, role: 'user', content: prompt, attachments: submittedFiles },
      { id: agentTurnId, role: 'agent', content: '', streaming: true }
    ]);
    if (
      pageMountedRef.current &&
      agentIdentityRef.current === workspaceKey &&
      activeCollaborationKeyRef.current === streamCollaborationKey
    ) {
      startTypewriter(agentTurnId);
    }

    const appendContent = (delta: string) => {
      const visibleDelta = streamedContent ? delta : delta.replace(/^\s+/, '');
      if (!visibleDelta) return;
      streamedContent += visibleDelta;
      if (
        pageMountedRef.current &&
        agentIdentityRef.current === workspaceKey &&
        activeCollaborationKeyRef.current === streamCollaborationKey
      ) {
        appendTypewriterDelta(agentTurnId, visibleDelta);
      } else {
        updateTurnsForCollaboration(workspaceKey, streamCollaborationKey, (items) =>
          items.map((turn) =>
            turn.id === agentTurnId ? { ...turn, content: streamedContent } : turn
          )
        );
      }
      updateTurnsForCollaboration(workspaceKey, streamCollaborationKey, (items) =>
        items.map((turn) =>
          turn.id === agentTurnId && turn.activity ? { ...turn, activity: undefined } : turn
        )
      );
    };

    const setActivity = (activity: string) => {
      updateTurnsForCollaboration(workspaceKey, streamCollaborationKey, (items) =>
        items.map((turn) =>
          turn.id === agentTurnId && !streamedContent ? { ...turn, activity } : turn
        )
      );
    };

    const publishProcess = (activity?: string) => {
      const snapshot = processSteps.map((step) => ({ ...step }));
      updateTurnsForCollaboration(workspaceKey, streamCollaborationKey, (items) =>
        items.map((turn) =>
          turn.id === agentTurnId
            ? {
                ...turn,
                process: snapshot.length > 0 ? snapshot : undefined,
                activity
              }
            : turn
        )
      );
    };

    const appendReasoning = (delta: string) => {
      if (!delta) return;
      streamedReasoning += delta;
      const existing = processSteps.find((step) => step.kind === 'reasoning');
      if (existing) {
        existing.title = '梳理回答思路';
        existing.detail = '正在分析问题重点和回答方式';
        existing.status = 'running';
      } else {
        processSteps = [
          ...processSteps,
          {
            id: 'reasoning',
            kind: 'reasoning',
            title: '梳理回答思路',
            detail: '正在分析问题重点和回答方式',
            status: 'running'
          }
        ];
      }
      publishProcess(streamedContent ? undefined : '正在梳理你的问题…');
    };

    const appendToolCall = (delta: ChatCompletionToolCallDelta) => {
      const index = delta.index ?? 0;
      const fallbackId = `tool-${index}`;
      const id = delta.id || fallbackId;
      const name = delta.name?.trim();
      const existing = processSteps.find((step) => step.id === id || step.id === fallbackId);
      const presentation = name
        ? toolWorkPresentation(name)
        : {
            kind: existing?.kind ?? ('tool_call' as const),
            title: existing?.title ?? '使用所需工具',
            detail: existing?.detail ?? '正在完成回答所需的操作'
          };
      if (existing) {
        existing.id = id;
        existing.kind = presentation.kind;
        existing.title = presentation.title;
        existing.detail = presentation.detail;
        existing.status = 'running';
      } else {
        processSteps = [
          ...processSteps,
          {
            id,
            kind: presentation.kind,
            title: presentation.title,
            detail: presentation.detail,
            status: 'running'
          }
        ];
      }
      publishProcess(
        streamedContent ? undefined : `正在${presentation.title.replace(/^正在/u, '')}…`
      );
    };

    try {
      if (persistConversation && !conversationId) {
        const detail = await createConversation.mutateAsync({
          agentId: agentRuntime.agentId,
          agentName: agentRuntime.agentName,
          modelId: selectedModelId,
          modelName: selectedModel?.displayName || params.debugModelName || selectedModelId,
          title: titleFromPrompt(prompt)
        });
        conversationId = detail.conversation.id;
        streamCollaborationKey = setConversationForCollaboration(
          workspaceKey,
          streamCollaborationKey,
          conversationId,
          false
        );
      }

      if (persistConversation && conversationId) {
        await createMessage.mutateAsync({
          conversationId,
          body: {
            role: 'user',
            content: prompt,
            modelId: selectedModelId,
            agentId: agentRuntime.agentId,
            agentKey: agentRuntime.agentKey,
            agentName: agentRuntime.agentName,
            responseLanguage: responseLanguage,
            files: fileMeta(submittedFiles),
            meta: requestMeta
          }
        });
      }
      let response: ChatCompletionResponse | undefined;
      if (runtimeExecute) {
        const result = await runtimeExecute({
          prompt,
          history: requestHistoryTurns(turns)
            .filter(({ content }) => content.trim())
            .slice(-12)
            .map(({ role, content }) => ({ role, content })),
          turnInstructions: [
            languageInstruction(responseLanguage),
            buildThinkingInstruction(thinkingMode),
            buildFileInstruction(submittedFiles)
          ].filter(Boolean),
          signal: streamController.signal,
          onActivity: setActivity,
          onProcess: (steps) => {
            processSteps = steps.map((step) => ({ ...step }));
            publishProcess(streamedContent ? undefined : '正在整理回答…');
          }
        });
        if (result.process?.length) {
          processSteps = result.process.map((step) => ({ ...step }));
          publishProcess(streamedContent ? undefined : '正在整理回答…');
        }
        gatewayRequestId = result.requestId;
        appendContent(result.content);
      } else {
        response = await invokeNativeInference(agentProtocol!, body, {
          onContent: appendContent,
          onReasoning: shouldShowReasoning ? appendReasoning : undefined,
          onToolCall: appendToolCall,
          signal: streamController.signal
        });
        gatewayRequestId = response.request_id;
      }
      const latencyMs = Math.round(performance.now() - startedAt);
      const responseReasoning = shouldShowReasoning && response ? extractReasoning(response) : '';
      if (!streamedReasoning && responseReasoning) appendReasoning(responseReasoning);
      if (response && !processSteps.some((step) => step.kind === 'tool_call')) {
        extractToolCalls(response).forEach((toolCall, index) => {
          appendToolCall({
            id: toolCall.id,
            index: toolCall.index ?? index,
            type: toolCall.type,
            name: toolCall.function?.name,
            arguments: toolCall.function?.arguments
          });
        });
      }
      const finalProcessSteps = trimProcessSteps(processSteps);
      const finalContent = streamedContent || (response ? extractContent(response) : '');
      if (!finalContent.trim() && finalProcessSteps.length === 0) {
        throw new ApiError(502, '网关返回了空响应', { requestId: gatewayRequestId });
      }
      const visibleContent =
        finalContent.trim() ||
        (finalProcessSteps.some((step) => step.kind !== 'reasoning')
          ? '已经完成所需工作，但暂未生成文本回复。'
          : '已经完成处理，但暂未生成文本回复。');
      completeTurnForCollaboration(
        workspaceKey,
        streamCollaborationKey,
        agentTurnId,
        visibleContent,
        {
          streaming: false,
          requestId: gatewayRequestId,
          activity: undefined,
          process: finalProcessSteps.length > 0 ? finalProcessSteps : undefined
        }
      );
      if (persistConversation && conversationId) {
        try {
          await createMessage.mutateAsync({
            conversationId,
            body: {
              role: 'assistant',
              content: visibleContent,
              modelId: selectedModelId,
              status: 'completed',
              latencyMs: latencyMs,
              agentId: agentRuntime.agentId,
              agentKey: agentRuntime.agentKey,
              agentName: agentRuntime.agentName,
              responseLanguage: responseLanguage,
              files: fileMeta(submittedFiles),
              meta: {
                ...requestMeta,
                requestId: gatewayRequestId,
                modelName: selectedModel?.displayName || selectedModelId,
                reasoningContent:
                  shouldShowReasoning && (streamedReasoning || responseReasoning)
                    ? streamedReasoning || responseReasoning
                    : undefined,
                processSteps: finalProcessSteps.length > 0 ? finalProcessSteps : undefined
              }
            }
          });
        } catch {
          void message.warning('回答已返回，但会话保存失败');
        }
      }
    } catch (error) {
      // Abort (unmount / workspace switch / superseded by a new send) is not a
      // gateway failure: leave whatever was streamed so far as-is and skip the
      // failed-turn UI + persistence path. The superseding send (or the new
      // workspace) owns the collaboration state now.
      if (isAbortError(error)) {
        if (manuallyStoppedStreamsRef.current.has(streamController)) {
          const stoppedContent = streamedContent
            ? `${streamedContent}\n\n已停止本次调试。`
            : '已停止本次调试。';
          completeTurnForCollaboration(
            workspaceKey,
            streamCollaborationKey,
            agentTurnId,
            stoppedContent,
            {
              failed: true,
              streaming: false,
              activity: undefined,
              process: trimProcessSteps(processSteps).map((step) => ({
                ...step,
                status: step.status === 'running' ? ('failed' as const) : step.status
              }))
            }
          );
        }
        return;
      }
      const latencyMs = Math.round(performance.now() - startedAt);
      // The gateway prefixes "Request-id: <id>" into error.message so the id
      // shows once at the front of what the user sees (no separate suffix).
      // requestId is still extracted from the X-Request-Id header (injected
      // into ApiError.body by gatewayFetch) for the failed turn's meta.
      const detail =
        error instanceof ApiError
          ? error.message
          : error instanceof Error && error.message.trim()
            ? error.message
            : '调试请求异常，请稍后重试';
      const requestId = gatewayRequestId || requestIdFromError(error);
      const failedProcessSteps = trimProcessSteps(processSteps).map((step) => ({
        ...step,
        status: step.status === 'running' ? ('failed' as const) : step.status
      }));
      const failureSubject = runtimeExecution
        ? '智能体'
        : studioPreview?.execute
          ? '智能体调试'
          : '网关请求';
      const failedContent = streamedContent
        ? `${streamedContent}\n\n${failureSubject}中断：${detail}`
        : `${failureSubject}失败：${detail}`;
      completeTurnForCollaboration(
        workspaceKey,
        streamCollaborationKey,
        agentTurnId,
        failedContent,
        {
          failed: true,
          streaming: false,
          requestId,
          activity: undefined,
          process: failedProcessSteps.length > 0 ? failedProcessSteps : undefined
        }
      );
      if (persistConversation && conversationId) {
        try {
          await createMessage.mutateAsync({
            conversationId,
            body: {
              role: 'assistant',
              content: failedContent,
              modelId: selectedModelId,
              status: 'failed',
              latencyMs: latencyMs,
              agentId: agentRuntime.agentId,
              agentKey: agentRuntime.agentKey,
              agentName: agentRuntime.agentName,
              responseLanguage: responseLanguage,
              files: fileMeta(submittedFiles),
              meta: {
                ...requestMeta,
                requestId: requestId,
                reasoningContent:
                  shouldShowReasoning && streamedReasoning ? streamedReasoning : undefined,
                processSteps: failedProcessSteps.length > 0 ? failedProcessSteps : undefined
              }
            }
          });
        } catch {
          // The visible failed turn already tells the user what happened.
        }
      }
      void message.error(detail);
    } finally {
      if (activeStreamControllerRef.current === streamController) {
        activeStreamControllerRef.current = null;
      }
      setSendingForCollaboration(workspaceKey, streamCollaborationKey, false);
      setAttachedFilesForCollaboration(workspaceKey, streamCollaborationKey, []);
    }
  }

  return (
    <main
      className={`agent-chat-page ${
        hasConversation ? 'agent-chat-page-active' : 'agent-chat-page-empty'
      }${workspacePanelVisible ? ' agent-chat-page-workspaces-open' : ''}${
        workspacePanelVisible && workspacePanelCollapsed
          ? ' agent-chat-page-workspaces-collapsed'
          : ''
      }${studioPreview?.embedded ? ' agent-chat-page-embedded' : ''}`}
      style={
        studioPreview?.embedded ? ({ '--agent-shell-offset': '0px' } as CSSProperties) : undefined
      }
    >
      {studioPreview?.embedded ? null : (
        <aside className="agent-collaboration-panel" aria-label="协作列表">
          <Button
            block
            className="agent-new-collaboration-button"
            icon={<Plus size={16} />}
            type="primary"
            onClick={startNewCollaboration}
          >
            新建对话
          </Button>
          <Input
            allowClear
            className="agent-collaboration-search"
            placeholder="搜索对话..."
            prefix={<Search size={15} />}
            value={collaborationSearch}
            onChange={(event) => setCollaborationSearch(event.target.value)}
          />
          <div className="agent-collaboration-groups">
            {conversations.isLoading ? (
              <div className="agent-collaboration-empty">协作加载中...</div>
            ) : conversationGroups.length === 0 ? (
              <div className="agent-collaboration-empty">
                {collaborationSearch.trim() ? '没有匹配的协作' : `暂无 ${agentDisplayName} 协作`}
              </div>
            ) : null}
            {conversationGroups.map((group) => (
              <section className="agent-collaboration-group" key={group.title}>
                <strong>{group.title}</strong>
                <div>
                  {group.conversations.map((collaboration) => {
                    const cachedCollaboration =
                      activeWorkspaceView.collaborations[collaboration.id];
                    const collaborationRunning = Boolean(cachedCollaboration?.isSending);
                    const collaborationCompletedAway = Boolean(cachedCollaboration?.completedAway);
                    return (
                      <div
                        key={collaboration.id}
                        className={`agent-collaboration-item${
                          activeConversationId === collaboration.id
                            ? ' agent-collaboration-item-active'
                            : ''
                        }${
                          collaborationRunning ? ' agent-collaboration-item-running' : ''
                        }${collaborationCompletedAway ? ' agent-collaboration-item-completed-away' : ''}`}
                      >
                        <button
                          type="button"
                          className="agent-collaboration-main"
                          onClick={() => selectCollaboration(collaboration.id)}
                        >
                          <MessageSquare size={16} aria-hidden />
                          <span>
                            <b>{collaboration.title}</b>
                            <small>
                              {collaboration.lastMessage || `${collaboration.messageCount} 条消息`}
                            </small>
                          </span>
                          <em>
                            {(collaborationRunning || collaborationCompletedAway) && (
                              <i
                                className={`agent-collaboration-state-dot${
                                  collaborationRunning
                                    ? ' agent-collaboration-state-dot-running'
                                    : ''
                                }`}
                                aria-label={collaborationRunning ? '正在执行' : '已完成'}
                              />
                            )}
                            {formatConversationTime(collaboration.updatedAt)}
                          </em>
                        </button>
                        <Dropdown
                          trigger={['click']}
                          placement="bottomRight"
                          menu={{
                            items: [
                              {
                                key: 'rename',
                                icon: <Pencil size={14} />,
                                label: '重命名'
                              },
                              {
                                key: 'pin',
                                icon: collaboration.pinned ? (
                                  <PinOff size={14} />
                                ) : (
                                  <Pin size={14} />
                                ),
                                label: collaboration.pinned ? '取消置顶' : '置顶'
                              },
                              {
                                key: 'delete',
                                danger: true,
                                icon: <Trash2 size={14} />,
                                label: '删除'
                              }
                            ],
                            onClick: ({ key, domEvent }) => {
                              domEvent.stopPropagation();
                              if (key === 'rename') {
                                openRenameCollaboration(collaboration);
                                return;
                              }
                              if (key === 'pin') {
                                void togglePinCollaboration(collaboration);
                                return;
                              }
                              if (key === 'delete') {
                                confirmDeleteCollaboration(collaboration);
                              }
                            }
                          }}
                        >
                          <button
                            type="button"
                            className="agent-collaboration-action-button"
                            aria-label={`${collaboration.title} 更多操作`}
                            onClick={(event) => event.stopPropagation()}
                          >
                            <MoreHorizontal size={15} aria-hidden />
                          </button>
                        </Dropdown>
                      </div>
                    );
                  })}
                </div>
              </section>
            ))}
          </div>
        </aside>
      )}

      <section className="agent-chat-shell">
        <div className="agent-chat-thread" ref={threadRef}>
          {turns.length === 0 && !isSending && (
            <div className={`agent-chat-empty${studioPreview ? ' is-studio-preview' : ''}`}>
              <strong>{studioPreview ? studioPreview.agentName : emptyTitle}</strong>
              {!studioPreview && (
                <div className="agent-quick-card-grid" aria-label="常用快捷场景">
                  {quickActions.map((action) => {
                    const Icon = action.icon;
                    return (
                      <button
                        className={`agent-quick-card agent-quick-card-${action.tone}`}
                        key={action.title}
                        type="button"
                        onClick={() => applyQuickAction(action.prompt)}
                      >
                        <span className="agent-quick-card-icon">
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
              )}
            </div>
          )}
          {turns.map((turn) => {
            const isUser = turn.role === 'user';
            const feedback = messageFeedback[turn.id];
            const isCopied = copiedTurnId === turn.id;
            const isRequestIdCopied = copiedRequestTurnId === turn.id;
            const tagged = isUser ? extractComposerTaggedPrompt(turn.content) : undefined;
            const visibleContent = isUser
              ? visibleComposerMessage(tagged?.rest ?? '', turn.attachments?.length ?? 0)
              : turn.content;
            const showUserTags = Boolean(tagged?.tags.length);
            return (
              <article
                className={`agent-chat-message agent-chat-message-${turn.role}${
                  turn.failed ? ' agent-chat-message-failed' : ''
                }`}
                key={turn.id}
              >
                {!isUser && <AgentAvatar label={agentRuntime.agentName} profile={agentProfile} />}
                <div className="agent-chat-bubble-wrap">
                  <div
                    className={`agent-chat-bubble${
                      turn.streaming ? ' agent-chat-bubble-streaming' : ''
                    }`}
                  >
                    {turn.process?.length ? (
                      <AgentWorkProcess steps={turn.process} active={turn.streaming} />
                    ) : null}
                    {isUser && (showUserTags || visibleContent) ? (
                      <ComposerTaggedContent
                        content={turn.content}
                        rest={
                          visibleContent ? <AgentMessageContent content={visibleContent} /> : null
                        }
                      />
                    ) : visibleContent ? (
                      <AgentMessageContent content={visibleContent} />
                    ) : turn.streaming && !turn.process?.length ? (
                      <div className="agent-chat-loading">
                        <span>{turn.activity || '正在处理你的问题…'}</span>
                        <b aria-hidden />
                      </div>
                    ) : null}
                    {isUser && turn.attachments?.length ? (
                      <AgentChatAttachmentCards items={turn.attachments} />
                    ) : null}
                  </div>
                  {!isUser && turn.content && (
                    <div className="agent-message-actions" aria-label="消息操作">
                      <Tooltip title={isCopied ? '已复制' : '复制'}>
                        <Button
                          aria-label="复制回答"
                          className={`agent-message-action${
                            isCopied ? ' agent-message-action-done' : ''
                          }`}
                          icon={isCopied ? <Check size={14} /> : <Copy size={14} />}
                          size="small"
                          type="text"
                          onClick={() => void copyTurnContent(turn)}
                        />
                      </Tooltip>
                      {turn.requestId && !studioPreview?.embedded && !runtimeExecution && (
                        <Tooltip
                          title={isRequestIdCopied ? '已复制 request-id' : '复制 request-id'}
                        >
                          <Button
                            aria-label="复制 request-id"
                            className={`agent-message-action${
                              isRequestIdCopied ? ' agent-message-action-done' : ''
                            }`}
                            icon={isRequestIdCopied ? <Check size={14} /> : <Bug size={14} />}
                            size="small"
                            type="text"
                            onClick={() => void copyTurnRequestId(turn)}
                          />
                        </Tooltip>
                      )}
                      <Tooltip title="有帮助">
                        <Button
                          aria-label="点赞"
                          aria-pressed={feedback === 'up'}
                          className={`agent-message-action${
                            feedback === 'up' ? ' agent-message-action-active' : ''
                          }`}
                          disabled={turn.streaming}
                          icon={<ThumbsUp size={14} />}
                          size="small"
                          type="text"
                          onClick={() => toggleMessageFeedback(turn.id, 'up')}
                        />
                      </Tooltip>
                      <Tooltip title="需改进">
                        <Button
                          aria-label="点踩"
                          aria-pressed={feedback === 'down'}
                          className={`agent-message-action${
                            feedback === 'down' ? ' agent-message-action-active' : ''
                          }`}
                          disabled={turn.streaming}
                          icon={<ThumbsDown size={14} />}
                          size="small"
                          type="text"
                          onClick={() => toggleMessageFeedback(turn.id, 'down')}
                        />
                      </Tooltip>
                    </div>
                  )}
                </div>
                {isUser && <UserAvatar label={currentUser?.name || '用户'} />}
              </article>
            );
          })}
        </div>

        <div className="agent-chat-composer">
          <AgentInputComposer
            className="agent-chat-input-composer"
            inputRef={composerInputRef}
            value={inputValue}
            onValueChange={setInputValue}
            onSubmit={sendMessage}
            placeholder={`向 ${agentDisplayName} 发送消息`}
            inputDisabled={Boolean(studioPreview?.executionUnavailableReason)}
            features={{
              suggestions: false,
              agents: Boolean(runtimeExecution && !studioPreview),
              permission: false,
              model: !runtimeExecution,
              voice: false
            }}
            agents={studioPreview ? [] : switchableAgents}
            agentsLoading={tenantAgentsQuery.isLoading}
            selectedParticipants={selectedComposerParticipants}
            onSelectedParticipantsChange={selectComposerParticipants}
            attachments={composerAttachments}
            onFilesSelected={attachContextFiles}
            onAttachmentRemove={removeAttachedFile}
            models={modelOptions}
            modelsLoading={!tenantScopeReady || modelsLoading || modelChanging}
            modelId={composerModelId}
            onModelChange={selectComposerModel}
            thinking={composerThinkingMode(thinkingMode)}
            onThinkingChange={(mode) => setThinkingMode(workspaceThinkingMode(mode))}
            execution={{
              busy: isSending,
              stop: {
                label: studioPreview?.embedded ? '停止调试' : '停止生成',
                onAction: stopStudioDebug
              }
            }}
            submitDisabled={
              (!inputValue.trim() && attachedFiles.length === 0) ||
              !selectedModelId ||
              !resolvedRuntimeConfig ||
              modelChanging ||
              Boolean(studioPreview?.executionUnavailableReason)
            }
          />
          {studioPreview?.executionUnavailableReason && (
            <div className="agent-studio-execution-hint" role="status">
              {studioPreview.executionUnavailableReason}
            </div>
          )}
        </div>
      </section>
      {workspacePanelVisible && !studioPreview?.embedded ? (
        <aside
          className={`agent-workspace-panel${
            workspacePanelCollapsed ? ' agent-workspace-panel-collapsed' : ''
          }`}
          aria-label="运行中的智能体"
        >
          <div className="agent-workspace-head">
            {!workspacePanelCollapsed && (
              <span>
                <strong>智能体</strong>
                <small>{openAgentWorkspaces.length} 个已打开</small>
              </span>
            )}
            <div>
              <Button
                aria-label={workspacePanelCollapsed ? '展开智能体列表' : '折叠智能体列表'}
                className="agent-workspace-icon-button"
                icon={
                  workspacePanelCollapsed ? <ChevronLeft size={16} /> : <ChevronRight size={16} />
                }
                size="small"
                type="text"
                onClick={() => setWorkspacePanelCollapsed((collapsed) => !collapsed)}
              />
              {!workspacePanelCollapsed && (
                <Button
                  aria-label="关闭智能体列表"
                  className="agent-workspace-icon-button"
                  icon={<X size={15} />}
                  size="small"
                  type="text"
                  onClick={() => setWorkspacePanelVisible(false)}
                />
              )}
            </div>
          </div>
          <div className="agent-workspace-list">
            {openAgentWorkspaces.map((workspace) => {
              const active = workspace.agentId === agentRuntime.agentId;
              const running = workspaceIsRunning(workspace);
              const completedAway = workspaceHasCompletedAway(workspace);
              const lastCollaboration = workspaceLastCollaboration(workspace);
              return (
                <button
                  className={`agent-workspace-item${
                    active ? ' agent-workspace-item-active' : ''
                  }${running ? ' agent-workspace-item-running' : ''}${
                    completedAway ? ' agent-workspace-item-completed-away' : ''
                  }`}
                  key={workspace.agentId}
                  type="button"
                  onClick={() => activateWorkspace(workspace.agentId)}
                >
                  <AgentAvatar label={workspace.agentName} profile={workspace.agentProfile} />
                  {!workspacePanelCollapsed && (
                    <span>
                      <b>{workspace.agentName}</b>
                      <small>
                        {running
                          ? '正在执行'
                          : completedAway
                            ? '已完成，待查看'
                            : lastCollaboration
                              ? collaborationPreview(lastCollaboration)
                              : '已打开'}
                      </small>
                    </span>
                  )}
                  {(running || completedAway) && <i aria-label={running ? '正在执行' : '已完成'} />}
                </button>
              );
            })}
          </div>
        </aside>
      ) : studioPreview?.embedded ? null : (
        <button
          className="agent-workspace-reopen"
          type="button"
          onClick={() => {
            setWorkspacePanelVisible(true);
            setWorkspacePanelCollapsed(false);
          }}
        >
          <Bot size={16} />
          <span>{openAgentWorkspaces.length}</span>
        </button>
      )}
    </main>
  );
}
