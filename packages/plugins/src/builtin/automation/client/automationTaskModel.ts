import dayjs from 'dayjs';
import type {
  AutomationPermission,
  AutomationRun,
  AutomationSchedule,
  AutomationSource as AutomationSourceWire,
  AutomationTask as AutomationTaskWire,
  AutomationTaskRequest
} from '@keeco/plugins/builtin/automation/client/api';

/**
 * View model for the workspace automation surface, plus the mapping to the
 * platform contract. The wire shape uses stable enum values and an explicit
 * timezone; the UI keeps the labels people read.
 */

export type PermissionMode = '请求批准' | '帮我批准' | '完全访问' | '限定来源研究';
export type FrequencyKind = 'daily' | 'weekly' | 'monthly' | 'once' | 'change';
export type AutomationSource = 'manual' | 'conversation' | 'agent_authored';

export interface AutomationFrequency {
  kind: FrequencyKind;
  source?: string;
  resource?: string;
  time: string;
  weekdays?: number[];
  dayOfMonth?: number;
  runAt?: string;
  timezone?: string;
}

export interface AutomationTask {
  observation?: { status: 'waiting' | 'checking' | 'unavailable'; checkedAt?: string };
  id: string;
  name: string;
  prompt: string;
  agentId?: string;
  agentName?: string;
  modelId: string;
  permission: PermissionMode;
  frequency: AutomationFrequency;
  enabled: boolean;
  source: AutomationSource;
  /** 2026-11 自动化设计: 完成后通知,映射 wire 的 notifyOnCompletion。 */
  notifyOnCompletion: boolean;
  createdAt: string;
  updatedAt: string;
  nextDueAt?: string;
  lastRunAt?: string;
  /** Monotonic row version; echoed back as the update/enable CAS guard. */
  version?: number;
  patchFields?: string[];
  /** Deterministic digest of the definition an enable approval binds. */
  definitionDigest?: string;
}

export type AutomationTaskDraft = Omit<AutomationTask, 'id' | 'createdAt' | 'updatedAt'> & {
  id?: string;
};

export interface AutomationRunRecord {
  id: string;
  automationId: string;
  automationName: string;
  status: 'pending' | 'running' | 'succeeded' | 'failed' | 'skipped';
  scheduledAt: string;
  startedAt?: string;
  executionId?: string;
  sessionId?: string;
  conversationId?: string;
  pendingInteraction?: boolean;
  reason?: string;
}

/** Shared run status copy for the list subtitle, runs list and detail page. */
export const runStatusLabels = {
  pending: '等待执行',
  running: '执行中',
  succeeded: '已完成',
  failed: '失败',
  skipped: '已跳过'
} as const;

const permissionToWire: Record<PermissionMode, AutomationPermission> = {
  限定来源研究: 'scoped_research',
  请求批准: 'request_approval',
  帮我批准: 'auto_approve',
  完全访问: 'full_access'
};

const permissionFromWire: Record<AutomationPermission, PermissionMode> = {
  scoped_research: '限定来源研究',
  request_approval: '请求批准',
  auto_approve: '帮我批准',
  full_access: '完全访问'
};

/** Editing the schedule preserves its actual authoring provenance. */
const sourceToWire: Record<AutomationSource, AutomationSourceWire> = {
  manual: 'manual',
  conversation: 'conversation',
  agent_authored: 'agent_authored'
};

const sourceFromWire: Record<AutomationSourceWire, AutomationSource> = {
  manual: 'manual',
  conversation: 'conversation',
  agent_authored: 'agent_authored'
};

/** The browser timezone the schedule is authored in; the platform stores it. */
export function currentTimezone(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
  } catch {
    return 'UTC';
  }
}

export function toAutomationTaskRequest(task: AutomationTaskDraft): AutomationTaskRequest {
  const schedule: AutomationSchedule = {
    kind: task.frequency.kind,
    timezone: task.frequency.timezone || currentTimezone()
  };
  if (task.frequency.kind === 'change') {
    schedule.source = task.frequency.source;
    schedule.resource = task.frequency.resource;
  } else if (task.frequency.kind === 'once') {
    schedule.runAt = task.frequency.runAt;
  } else {
    schedule.time = normalizeClockTime(task.frequency.time);
    if (
      task.frequency.kind === 'daily' &&
      task.frequency.weekdays?.length &&
      task.frequency.weekdays.length < 7
    ) {
      schedule.kind = 'weekly';
      schedule.weekdays = task.frequency.weekdays;
    }
    if (task.frequency.kind === 'weekly') {
      schedule.weekdays = task.frequency.weekdays?.length ? task.frequency.weekdays : [1];
    }
    if (task.frequency.kind === 'monthly') {
      schedule.dayOfMonth = task.frequency.dayOfMonth ?? 1;
    }
  }
  return {
    name: task.name,
    prompt: task.prompt,
    agentId: task.agentId,
    modelId: task.modelId,
    permission: permissionToWire[task.permission],
    schedule,
    enabled: task.enabled,
    source: sourceToWire[task.source],
    notifyOnCompletion: task.notifyOnCompletion,
    expectedDefinitionDigest: task.definitionDigest,
    patchFields: task.patchFields
  };
}

export function fromAutomationTaskWire(
  wire: AutomationTaskWire,
  agentName?: string
): AutomationTask {
  return {
    id: wire.id,
    name: wire.name,
    prompt: wire.prompt,
    agentId: wire.agentId,
    agentName,
    modelId: wire.modelId || 'auto',
    permission: permissionFromWire[wire.permission] ?? '请求批准',
    frequency: {
      source: wire.schedule.source,
      resource: wire.schedule.resource,
      kind: wire.schedule.kind,
      time: wire.schedule.time ?? '09:00',
      weekdays: wire.schedule.weekdays,
      dayOfMonth: wire.schedule.dayOfMonth,
      runAt: wire.schedule.runAt,
      timezone: wire.schedule.timezone
    },
    enabled: wire.enabled,
    observation: wire.observation,
    source: sourceFromWire[wire.source] ?? 'manual',
    notifyOnCompletion: wire.notifyOnCompletion === true,
    createdAt: wire.createdAt,
    updatedAt: wire.updatedAt,
    nextDueAt: wire.nextDueAt,
    lastRunAt: wire.lastRunAt,
    version: wire.version,
    definitionDigest: wire.definitionDigest
  };
}

export function fromAutomationRunWire(run: AutomationRun, taskName: string): AutomationRunRecord {
  return {
    id: run.id,
    automationId: run.taskId,
    automationName: run.taskName || taskName,
    status: run.status,
    scheduledAt: run.scheduledAt,
    startedAt: run.startedAt,
    executionId: run.agentExecutionId,
    sessionId: run.sessionId,
    pendingInteraction: run.pendingInteraction,
    reason:
      run.reason === 'automation_research_scope_changed'
        ? '智能体的来源或工具范围已变化，请重新确认限定来源研究权限。'
        : run.reason
  };
}

export function defaultAutomationFrequency(): AutomationFrequency {
  return { kind: 'daily', time: '09:00', weekdays: [1, 2, 3, 4, 5] };
}

export function normalizeClockTime(value?: string): string {
  const match = value?.trim().match(/^(\d{1,2}):([0-9]{1,2})$/u);
  if (!match) return '09:00';
  const hour = Number(match[1]);
  const minute = Number(match[2]);
  if (hour > 23 || minute > 59) return '09:00';
  return `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`;
}

export function formatFrequency(frequency: AutomationFrequency): string {
  if (frequency.kind === 'change') return '记忆变化时';
  const time = frequency.time || '09:00';
  if (frequency.kind === 'once') {
    return frequency.runAt
      ? `单次 · ${dayjs(frequency.runAt).format('YYYY-MM-DD HH:mm')}`
      : '单次 · 待设置';
  }
  if (frequency.kind === 'daily') {
    return frequency.weekdays?.length === 5 ? `工作日 ${time}` : `每天 ${time}`;
  }
  if (frequency.kind === 'weekly') {
    const days = frequency.weekdays?.length ? frequency.weekdays : [1];
    if (days.length === 5 && [1, 2, 3, 4, 5].every((day) => days.includes(day)))
      return `工作日 ${time}`;
    return `每周${days.map((day) => ['日', '一', '二', '三', '四', '五', '六'][day]).join('、')} ${time}`;
  }
  return `每月${frequency.dayOfMonth ?? 1}日 ${time}`;
}

const weekdayLabels = ['日', '一', '二', '三', '四', '五', '六'] as const;

/**
 * Task-detail phrasing for the trigger condition, matching the automation
 * design: 每周一至周五 08:00 / 每天 09:00 / 每月 1 日 09:00 / 单次 / 记忆变化时.
 */
export function formatScheduleCondition(frequency: AutomationFrequency): string {
  if (frequency.kind === 'change') return '记忆变化时';
  const time = frequency.time || '09:00';
  if (frequency.kind === 'once') {
    return frequency.runAt ? dayjs(frequency.runAt).format('YYYY-MM-DD HH:mm') : '待设置';
  }
  const weekdays = frequency.weekdays?.length ? frequency.weekdays : [1, 2, 3, 4, 5];
  if (frequency.kind === 'daily') {
    return weekdays.length === 5 && [1, 2, 3, 4, 5].every((day) => weekdays.includes(day))
      ? `每周一至周五 ${time}`
      : `每天 ${time}`;
  }
  if (frequency.kind === 'weekly') {
    if (weekdays.length === 5 && [1, 2, 3, 4, 5].every((day) => weekdays.includes(day)))
      return `每周一至周五 ${time}`;
    const days = [...weekdays].sort((left, right) => left - right);
    return `每周${days.map((day) => weekdayLabels[day]).join('、')} ${time}`;
  }
  return `每月 ${frequency.dayOfMonth ?? 1} 日 ${time}`;
}

/** `Asia/Shanghai (UTC+08:00)` for the detail page; falls back to the raw id. */
export function timezoneLabel(timezone?: string): string {
  const zone = timezone?.trim() || currentTimezone();
  try {
    const parts = new Intl.DateTimeFormat('en-US', {
      timeZone: zone,
      timeZoneName: 'longOffset'
    }).formatToParts();
    const name = parts.find((part) => part.type === 'timeZoneName')?.value ?? '';
    const match = name.match(/GMT([+-])(\d{1,2})(?::(\d{2}))?/);
    if (match) {
      const sign = match[1];
      const hours = match[2]!.padStart(2, '0');
      const minutes = match[3] ?? '00';
      return `${zone} (UTC${sign}${hours}:${minutes})`;
    }
  } catch {
    /* Fall through to the bare zone id for invalid zones. */
  }
  return zone;
}
