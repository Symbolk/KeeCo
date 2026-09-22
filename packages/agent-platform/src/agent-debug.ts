import { createHash, randomUUID } from 'node:crypto';
import { AgentPlatformError } from './types.js';
import { isGraphAgentSpec } from './graph-definition/index.js';
import { DIGEST_PATTERN } from './spec.js';
import type { AgentSpec } from './spec.js';

/**
 * Agent debug compile domain (P19 batch 26), mirroring the workflow debug
 * compile semantics (workflow-debug.ts) at record level: a debug runtime
 * revision is the minted compile product of one authoring snapshot, with real
 * digests, a TTL (24h default, legacy workflowDebugRuntimeTTL) and
 * manual/http-only triggers (legacy admission rule; a default manual trigger
 * is synthesized when the spec declares none). Execution triggering records a
 * real tracked execution row (runtime authority 'debug'); nothing in this
 * module fabricates a run result.
 *
 * Agent-specific record fields beyond the workflow shape:
 * - executionMode projects the spec's executionRequirements.deploymentTarget
 *   (sandbox | platform | external) — the frontend refuses to start a debug
 *   conversation when the compiled mode disagrees with the draft's sandbox
 *   requirement;
 * - memoryConfigured is true when the pinned spec binds at least one plugin
 *   operation from the memory turn vocabulary (append_message /
 *   recall_context / commit_session).
 */

export const AGENT_DEBUG_DEFAULT_TTL_MS = 24 * 3_600_000;
export const AGENT_DEBUG_MANUAL_TRIGGER_ID = 'agent-debug-manual';
export const AGENT_DEBUG_REVISION_SCHEMA = 'agent-debug-runtime-revision.tlaic.io/v1';
export const AGENT_DEBUG_MEMORY_OPERATIONS = [
  'append_message',
  'recall_context',
  'commit_session'
] as const;

export const newAgentDebugRevisionId = () => `adbg_${randomUUID().replace(/-/g, '').slice(0, 24)}`;

export interface AgentDebugTrigger {
  readonly triggerId: string;
  readonly kind: 'manual' | 'http';
}

export type AgentDebugExecutionMode = 'sandbox' | 'platform' | 'external';

export interface AgentAuthoringSnapshotRecord {
  readonly id: string;
  readonly tenantId: string;
  readonly agentId: string;
  readonly purpose: 'admission' | 'debug';
  readonly behaviorDigest: string;
  readonly authorityDigest: string;
  readonly workflowBindings: readonly Record<string, unknown>[];
  readonly viewDigest: string;
  readonly canonicalSpec: AgentSpec | undefined;
  readonly createdBy: string;
  readonly createdAt: Date;
}

export interface AgentDebugRuntimeRevisionRecord {
  readonly id: string;
  readonly tenantId: string;
  readonly agentId: string;
  readonly snapshotId: string;
  readonly behaviorDigest: string;
  readonly revisionDigest: string;
  readonly planDigest: string;
  readonly executionMode: AgentDebugExecutionMode;
  readonly memoryConfigured: boolean;
  readonly triggers: readonly AgentDebugTrigger[];
  readonly environmentId: string;
  readonly createdBy: string;
  readonly createdAt: Date;
  readonly expiresAt: Date;
}

function stableStringify(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value) ?? 'null';
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(',')}]`;
  const entries = Object.entries(value as Record<string, unknown>)
    .filter(([, v]) => v !== undefined)
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([k, v]) => `${JSON.stringify(k)}:${stableStringify(v)}`);
  return `{${entries.join(',')}}`;
}

const sha256 = (body: string): string =>
  `sha256:${createHash('sha256').update(body, 'utf8').digest('hex')}`;

/** Debug trigger projection (legacy): only manual/http triggers are admissible. */
export function agentDebugTriggersOf(spec: AgentSpec): AgentDebugTrigger[] {
  const projected = spec.triggerContract.triggers
    .filter((trigger) => trigger.kind === 'manual' || trigger.kind === 'http')
    .map((trigger) => ({ triggerId: trigger.id, kind: trigger.kind as 'manual' | 'http' }));
  if (projected.length > 0) return projected;
  return [{ triggerId: AGENT_DEBUG_MANUAL_TRIGGER_ID, kind: 'manual' }];
}

/** Execution mode projection: the spec's declared deployment target. */
export function agentDebugExecutionModeOf(spec: AgentSpec): AgentDebugExecutionMode {
  if (isGraphAgentSpec(spec))
    throw new AgentPlatformError(
      'agent_graph_unsupported',
      'graph debug execution is not implemented'
    );
  return spec.executionRequirements.deploymentTarget;
}

/** Memory projection: any plugin binding carrying a memory turn operation. */
export function agentDebugMemoryConfiguredOf(spec: AgentSpec): boolean {
  const memory = new Set<string>(AGENT_DEBUG_MEMORY_OPERATIONS);
  return spec.pluginBindings.some((binding) =>
    binding.operations.some((operation) => memory.has(operation))
  );
}

/** Plan digest over the pinned behavior + projected triggers. */
export function agentDebugPlanDigest(
  behaviorDigest: string,
  triggers: readonly AgentDebugTrigger[]
): string {
  if (!DIGEST_PATTERN.test(behaviorDigest))
    throw new AgentPlatformError('agent_invalid', 'behavior digest malformed');
  return sha256(
    stableStringify({
      schemaVersion: 'agent-debug-plan.tlaic.io/v1',
      behaviorDigest,
      triggers
    })
  );
}

/**
 * Revision digest — the idempotency anchor. Deliberately excludes createdAt /
 * expiresAt so recompiling an unchanged snapshot replays to the same row.
 */
export function agentDebugRevisionDigest(input: {
  tenantId: string;
  agentId: string;
  snapshotId: string;
  behaviorDigest: string;
  planDigest: string;
  executionMode: AgentDebugExecutionMode;
  memoryConfigured: boolean;
  environmentId: string;
}): string {
  return sha256(
    stableStringify({
      schemaVersion: AGENT_DEBUG_REVISION_SCHEMA,
      tenantId: input.tenantId,
      agentId: input.agentId,
      snapshotId: input.snapshotId,
      behaviorDigest: input.behaviorDigest,
      planDigest: input.planDigest,
      executionMode: input.executionMode,
      memoryConfigured: input.memoryConfigured,
      environmentId: input.environmentId
    })
  );
}

/** Legacy expiry rule: a revision whose TTL has passed admits nothing. */
export function isAgentDebugRevisionExpired(
  revision: Pick<AgentDebugRuntimeRevisionRecord, 'expiresAt'>,
  now: Date
): boolean {
  return now.getTime() >= revision.expiresAt.getTime();
}
