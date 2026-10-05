import dayjs from 'dayjs';
import type {
  AutomationPermission,
  AutomationRun,
  AutomationSchedule,
  AutomationSource as AutomationSourceWire,
  AutomationTask as AutomationTaskWire,
  AutomationTaskRequest
} from '@tlaic/shared/api';

/**
 * View model for the workspace automation surface, plus the mapping to the
 * platform contract. The wire shape uses stable enum values and an explicit
 * timezone; the UI keeps the labels people read.
 */

export type PermissionMode = '请求批准' | '帮我批准' | '完全访问';
export type FrequencyKind = 'daily' | 'weekly' | 'monthly' | 'once';
/**
 * `conversation_model_only` exists only to project historical `conversation`
 * rows for reading; no new write may carry it — saving such a task writes
 * `agent_authored`.
 */
export type AutomationSource = 'manual' | 'conversation_model_only' | 'agent_authored';

export interface AutomationFrequency {
  kind: FrequencyKind;
  time: string;
  weekdays?: number[];
  dayOfMonth?: number;
  runAt?: string;
  timezone?: string;
}

export interface AutomationTask {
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
  createdAt: string;
  updatedAt: string;
  nextDueAt?: string;
  /** Monotonic row version; echoed back as the update/enable CAS guard. */
  version?: number;
  patchFields?: string[];
  /** Deterministic digest of the definition an enable approval binds. */
  definitionDigest?: string;
}

export interface AutomationRunRecord {
  id: string;
  automationId: string;
  automationName: string;
  status: 'pending' | 'running' | 'succeeded' | 'failed' | 'skipped';
  scheduledAt: string;
  startedAt?: string;
  sessionId?: string;
  conversationId?: string;
  reason?: string;
}

const permissionToWire: Record<PermissionMode, AutomationPermission> = {
  请求批准: 'request_approval',
  帮我批准: 'auto_approve',
  完全访问: 'full_access'
};

const permissionFromWire: Record<AutomationPermission, PermissionMode> = {
  request_approval: '请求批准',
  auto_approve: '帮我批准',
  full_access: '完全访问'
};

/**
 * The write map never emits `conversation`: historical model-only rows are
 * re-authored as `agent_authored` the next time they are saved.
 */
const sourceToWire: Record<AutomationSource, AutomationSourceWire> = {
  manual: 'manual',
  conversation_model_only: 'agent_authored',
  agent_authored: 'agent_authored'
};

const sourceFromWire: Record<AutomationSourceWire, AutomationSource> = {
  manual: 'manual',
  conversation: 'conversation_model_only',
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

export function toAutomationTaskRequest(task: AutomationTask): AutomationTaskRequest {
  const schedule: AutomationSchedule = {
    kind: task.frequency.kind,
    timezone: task.frequency.timezone || currentTimezone()
  };
  if (task.frequency.kind === 'once') {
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
    modelId: wire.modelId ?? 'auto',
    permission: permissionFromWire[wire.permission] ?? '帮我批准',
    frequency: {
      kind: wire.schedule.kind,
      time: wire.schedule.time ?? '09:00',
      weekdays: wire.schedule.weekdays,
      dayOfMonth: wire.schedule.dayOfMonth,
      runAt: wire.schedule.runAt,
      timezone: wire.schedule.timezone
    },
    enabled: wire.enabled,
    source: sourceFromWire[wire.source] ?? 'manual',
    createdAt: wire.createdAt,
    updatedAt: wire.updatedAt,
    nextDueAt: wire.nextDueAt,
    version: wire.version,
    definitionDigest: wire.definitionDigest
  };
}

export function fromAutomationRunWire(run: AutomationRun, taskName: string): AutomationRunRecord {
  return {
    id: run.id,
    automationId: run.taskId,
    automationName: taskName,
    status: run.status,
    scheduledAt: run.scheduledAt,
    startedAt: run.startedAt,
    sessionId: run.agentExecutionId,
    reason: run.reason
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
    return `每周${days.map((day) => ['日', '一', '二', '三', '四', '五', '六'][day]).join('、')} ${time}`;
  }
  return `每月${frequency.dayOfMonth ?? 1}日 ${time}`;
}
