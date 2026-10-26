import { createHash } from 'node:crypto';
import { z } from 'zod';
import { runBudgetSchema, agentResearchSchema } from '@keeco/contracts';
import { normalizeSchedule, scheduleSchema } from './schedule.js';

export class AutomationError extends Error {
  constructor(
    readonly code: string,
    readonly status: number,
    message: string
  ) {
    super(message);
  }
}
export const actorSchema = z.strictObject({
  tenantId: z.string().trim().min(1),
  userId: z.string().trim().min(1)
});
export type AutomationActor = z.infer<typeof actorSchema>;
export const definitionSchema = z.strictObject({
  name: z.string().trim().min(1).max(200),
  prompt: z.string().trim().min(1).max(8000),
  agentId: z.string().trim().max(256).default(''),
  modelId: z.string().trim().max(256).default(''),
  permission: z
    .enum(['request_approval', 'auto_approve', 'full_access', 'scoped_research'])
    .default('request_approval'),
  schedule: scheduleSchema,
  enabled: z.boolean().default(false),
  source: z.enum(['manual', 'conversation', 'agent_authored']).default('manual'),
  researchConsent: agentResearchSchema.optional(),
  /**
   * B08: optional per-task execution budget forwarded into the native Run
   * submission (partial fields merge over the ledger default). Absent keeps
   * the ledger default; the value is part of the definition digest (binds
   * enable approvals) and of every occurrence snapshot, so the frozen
   * automation handoff covers it end-to-end.
   */
  budget: runBudgetSchema.partial().optional()
});
const fields = [
  'name',
  'prompt',
  'agentId',
  'modelId',
  'permission',
  'schedule',
  'enabled',
  'source',
  'budget',
  'researchConsent'
] as const;
export const commandSchema = definitionSchema.partial().extend({
  idempotencyKey: z.string().trim().min(1).max(256).optional(),
  expectedVersion: z.number().int().positive().optional(),
  patchFields: z.array(z.enum(fields)).max(fields.length).optional()
});
export type TaskDefinition = z.infer<typeof definitionSchema>;
export type TaskCommand = z.input<typeof commandSchema>;
export interface AutomationTask extends TaskDefinition {
  id: string;
  tenantId: string;
  ownerUserId: string;
  version: number;
  definitionDigest: string;
  nextDueAt: string | null;
  lastRunAt: string | null;
  createdAt: string;
  updatedAt: string;
}
export interface AutomationRun {
  sessionId?: string;
  pendingInteraction?: boolean;
  id: string;
  tenantId: string;
  ownerUserId: string;
  taskId: string;
  status: 'pending' | 'running' | 'succeeded' | 'failed' | 'skipped';
  scheduledAt: string;
  startedAt: string | null;
  finishedAt: string | null;
  agentExecutionId: string | null;
  reason: string | null;
  createdAt: string;
}
export interface AutomationWork {
  run: AutomationRun;
  input: TaskDefinition;
  prepared: Record<string, unknown> | null;
  fence: string;
  attempts: number;
}
export function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
  if (value !== null && typeof value === 'object')
    return `{${Object.entries(value)
      .filter(([, v]) => v !== undefined)
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([k, v]) => `${JSON.stringify(k)}:${canonical(v)}`)
      .join(',')}}`;
  return JSON.stringify(value);
}
export function digest(value: unknown): string {
  return `sha256:${createHash('sha256').update(canonical(value)).digest('hex')}`;
}
export function normalizeDefinition(input: unknown): TaskDefinition {
  const value = definitionSchema.parse(input);
  if (value.permission === 'scoped_research' && !value.researchConsent)
    throw new AutomationError(
      'automation_research_consent_required',
      422,
      '请先确认具体研究来源与站内报告权限。'
    );
  if (value.enabled && !value.agentId)
    throw new AutomationError(
      'automation_agent_required',
      422,
      'Choose an execution Agent before enabling.'
    );
  return { ...value, modelId: value.modelId === 'auto' ? '' : value.modelId, schedule: normalizeSchedule(value.schedule) };
}
export function definitionOf(task: AutomationTask): TaskDefinition {
  return Object.fromEntries(fields.map((field) => [field, task[field]])) as TaskDefinition;
}
export function applyCommand(command: TaskCommand, current?: AutomationTask): TaskDefinition {
  const parsed = commandSchema.parse(command);
  const { patchFields } = parsed;
  const body = Object.fromEntries(fields.map((field) => [field, parsed[field]]));
  if (current && patchFields) {
    const patch = Object.fromEntries(patchFields.map((field) => [field, body[field]]));
    return normalizeDefinition({ ...definitionOf(current), ...patch });
  }
  return normalizeDefinition(body);
}
export function definitionDigest(actor: AutomationActor, definition: TaskDefinition): string {
  const content = Object.fromEntries(
    fields.filter((field) => field !== 'enabled').map((field) => [field, definition[field]])
  );
  return digest({ schema: 'keeco-automation-definition-v1', actor, content });
}
