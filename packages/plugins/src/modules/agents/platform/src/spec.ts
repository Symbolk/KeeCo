import {
  assetI18nSchema,
  assetLocalizationShape,
  compatibleTextSchema,
  localizedAsset
} from '@keeco/contracts';
import { createHash } from 'node:crypto';
import { z } from 'zod';
import {
  graphAgentSpecSchema,
  isGraphAgentSpec,
  canonicalGraphDefinition,
  validateGraphDefinition
} from './graph-definition/index.js';

/**
 * AgentSpec model + canonicalization (P12a). Semantics ported from the legacy
 * Go domain (`agent/canonical.go`, `spec.go`):
 * - identity constants apiVersion `agent.tlaic.io/v1alpha1`, kind `Agent`;
 * - normalization sorts every order-insensitive collection by its stable key
 *   and materializes nil slices as empty arrays before serialization;
 * - the digest is sha256 over the canonical JSON (stable key order, no
 *   whitespace, undefined dropped), labelled `agent-spec-canonicalizer/v1`.
 *
 * Draft saves fingerprint WITHOUT full validation (incomplete studio drafts
 * must be savable); revision pins / construction require `canonicalizeSpec`,
 * which fails unless `validateAgentSpec` reports zero errors. Digests are
 * authoritative within this platform — they are NOT byte-compatible with the
 * Go backend's canonical bytes (documented migration boundary).
 */

export const AGENT_API_VERSION = 'agent.tlaic.io/v1alpha1';
export const AGENT_KIND = 'Agent';
export const CANONICAL_COMPILER_VERSION = 'agent-spec-canonicalizer/v1';

export const DIGEST_PATTERN = /^sha256:[0-9a-f]{64}$/;

export const TRIGGER_KINDS = [
  'conversation',
  'http',
  'schedule',
  'event',
  'queue',
  'webhook',
  'manual',
  'agentCall'
] as const;
export type TriggerKind = (typeof TRIGGER_KINDS)[number];

export const EXPERIENCE_SURFACE_KINDS = [
  'chat',
  'workspace',
  'api',
  'files',
  'terminal',
  'logs'
] as const;

export const DEPENDENCY_KINDS = [
  'plugin',
  'model',
  'skill',
  'agent',
  'artifact',
  'workflow'
] as const;

export const legacyAgentSpecSchema = z.strictObject({
  apiVersion: z.string(),
  kind: z.string(),
  metadata: z.strictObject({
    ...assetLocalizationShape,
    key: z.string().default(''),
    name: compatibleTextSchema(200).default(''),
    description: compatibleTextSchema().default(''),
    tags: z.array(z.string()).default([])
  }),
  protocolPolicy: z
    .strictObject({ a2a: z.boolean(), publicCard: z.boolean().optional() })
    .optional(),
  interface: z
    .strictObject({
      inputSchemaRef: z.string().default(''),
      outputSchemaRef: z.string().default('')
    })
    .default({ inputSchemaRef: '', outputSchemaRef: '' }),
  graph: z
    .strictObject({
      nodes: z
        .array(
          z.strictObject({
            id: z.string(),
            kind: z.string().default(''),
            name: z.string().default(''),
            // Node-kind-specific configuration. Deep per-kind validation is
            // owned by the P12c pattern migration; the authoring core keeps
            // it opaque but durable.
            config: z.record(z.string(), z.unknown()).default({})
          })
        )
        .default([]),
      controlEdges: z
        .array(
          z.strictObject({
            id: z.string().default(''),
            from: z.string(),
            to: z.string(),
            condition: z.string().default('')
          })
        )
        .default([]),
      schemas: z
        .array(
          z.strictObject({
            name: z.string(),
            schema: z.unknown().optional()
          })
        )
        .default([])
    })
    .default({ nodes: [], controlEdges: [], schemas: [] }),
  instructions: z
    .strictObject({
      system: z.string().default(''),
      guardrails: z.array(z.string()).default([])
    })
    .default({ system: '', guardrails: [] }),
  conversation: z
    .strictObject({
      i18n: assetI18nSchema.optional(),
      greeting: compatibleTextSchema(4000).default(''),
      suggestedQuestions: z.array(compatibleTextSchema(200)).max(8).default([]),
      followUp: z
        .strictObject({
          enabled: z.boolean().default(false),
          instruction: z.string().default('')
        })
        .nullable()
        .default(null)
    })
    .nullable()
    .default(null),
  pluginBindings: z
    .array(
      z.strictObject({
        id: z.string(),
        pluginDependencyId: z.string().default(''),
        packageSource: z
          .strictObject({ installationHandle: z.string().min(1), componentKey: z.string().min(1) })
          .optional(),
        operations: z.array(z.string()).default([])
      })
    )
    .default([]),
  stateContract: z
    .strictObject({
      slots: z
        .array(
          z.strictObject({
            id: z.string(),
            schemaRef: z.string().default(''),
            persistence: z.enum(['execution', 'session', 'durable']).default('execution')
          })
        )
        .default([])
    })
    .default({ slots: [] }),
  triggerContract: z
    .strictObject({
      triggers: z
        .array(
          z.strictObject({
            id: z.string(),
            kind: z.enum(TRIGGER_KINDS),
            inputSchemaRef: z.string().default(''),
            http: z
              .strictObject({ method: z.string().default(''), path: z.string().default('') })
              .nullable()
              .default(null),
            schedule: z
              .strictObject({ cron: z.string().default(''), timezone: z.string().default('') })
              .nullable()
              .default(null),
            event: z
              .strictObject({ eventType: z.string().default('') })
              .nullable()
              .default(null),
            queue: z
              .strictObject({ messageType: z.string().default('') })
              .nullable()
              .default(null),
            webhook: z
              .strictObject({
                path: z.string().default(''),
                signaturePolicy: z.string().default('')
              })
              .nullable()
              .default(null)
          })
        )
        .default([])
    })
    .default({ triggers: [] }),
  executionRequirements: z
    .strictObject({
      networkPolicy: z.enum(['isolated', 'restricted', 'open']).default('isolated'),
      deploymentTarget: z.enum(['sandbox', 'platform', 'external']).default('sandbox'),
      sandboxProvider: z.string().default('')
    })
    .default({ networkPolicy: 'isolated', deploymentTarget: 'sandbox', sandboxProvider: '' }),
  experience: z
    .strictObject({
      surfaces: z
        .array(
          z.strictObject({
            id: z.string(),
            kind: z.enum(EXPERIENCE_SURFACE_KINDS),
            title: z.string().default(''),
            serviceName: z.string().default(''),
            path: z.string().default('')
          })
        )
        .default([])
    })
    .default({ surfaces: [] }),
  evaluationPolicy: z
    .strictObject({ requiredSuites: z.array(z.string()).default([]) })
    .default({ requiredSuites: [] }),
  observabilityPolicy: z
    .strictObject({
      traceLevel: z.enum(['none', 'execution', 'node']).default('execution'),
      logRetentionDays: z.number().int().min(0).max(3650).default(30),
      metrics: z.array(z.string()).default([])
    })
    .default({ traceLevel: 'execution', logRetentionDays: 30, metrics: [] }),
  dependencyRequirements: z
    .array(
      z.strictObject({
        id: z.string(),
        kind: z.enum(DEPENDENCY_KINDS),
        revisionDigest: z.string().default('')
      })
    )
    .default([])
});

export const agentSpecSchema = z.union([legacyAgentSpecSchema, graphAgentSpecSchema]);
export type LegacyAgentSpec = z.infer<typeof legacyAgentSpecSchema>;
export type AgentSpec = z.infer<typeof agentSpecSchema>;

/** Parse the draft shape. Throws ZodError on malformed input. */
export function parseAgentSpec(input: unknown): AgentSpec {
  return agentSpecSchema.parse(input);
}

export function isAgentSpecIdentity(spec: AgentSpec): boolean {
  return spec.apiVersion === AGENT_API_VERSION && spec.kind === AGENT_KIND;
}

const sortedStrings = (values: readonly string[]): string[] =>
  [...values].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));

const byId = <T extends { id: string }>(items: readonly T[]): T[] =>
  [...items].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));

/** Normalize per the legacy rules: sort order-insensitive sets, nil → []. */
export function normalizeAgentSpec(spec: AgentSpec): AgentSpec {
  if (isGraphAgentSpec(spec)) return structuredClone(spec);
  return {
    ...spec,
    metadata: { ...spec.metadata, tags: sortedStrings(spec.metadata.tags) },
    graph: {
      nodes: byId(spec.graph.nodes),
      controlEdges: [...spec.graph.controlEdges].sort((a, b) => {
        const key = (e: { from: string; to: string; id: string }) => `${e.from}→${e.to}#${e.id}`;
        const left = key(a);
        const right = key(b);
        return left < right ? -1 : left > right ? 1 : 0;
      }),
      schemas: [...spec.graph.schemas].sort((a, b) =>
        a.name < b.name ? -1 : a.name > b.name ? 1 : 0
      )
    },
    instructions: { ...spec.instructions, guardrails: sortedStrings(spec.instructions.guardrails) },
    pluginBindings: byId(spec.pluginBindings).map((binding) => ({
      ...binding,
      operations: sortedStrings(binding.operations)
    })),
    stateContract: { slots: byId(spec.stateContract.slots) },
    triggerContract: { triggers: byId(spec.triggerContract.triggers) },
    experience: { surfaces: byId(spec.experience.surfaces) },
    evaluationPolicy: { requiredSuites: sortedStrings(spec.evaluationPolicy.requiredSuites) },
    observabilityPolicy: {
      ...spec.observabilityPolicy,
      metrics: sortedStrings(spec.observabilityPolicy.metrics)
    },
    dependencyRequirements: byId(spec.dependencyRequirements)
  };
}

/** Stable JSON: object keys sorted recursively, undefined dropped. */
function stableStringify(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value) ?? 'null';
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(',')}]`;
  const entries = Object.entries(value as Record<string, unknown>)
    .filter(([, v]) => v !== undefined)
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([k, v]) => `${JSON.stringify(k)}:${stableStringify(v)}`);
  return `{${entries.join(',')}}`;
}

export interface CanonicalSpec {
  readonly compilerVersion: string;
  readonly json: string;
  readonly digest: string;
}

function canonicalOf(spec: AgentSpec): CanonicalSpec {
  if (isGraphAgentSpec(spec)) return canonicalGraphDefinition(spec);
  const json = stableStringify(normalizeAgentSpec(spec));
  const digest = `sha256:${createHash('sha256').update(json, 'utf8').digest('hex')}`;
  return { compilerVersion: CANONICAL_COMPILER_VERSION, json, digest };
}

/** Draft fingerprint: no full validation — incomplete drafts must save. */
export function fingerprintSpec(spec: AgentSpec): CanonicalSpec {
  return canonicalOf(spec);
}

export interface ValidationIssue {
  readonly severity: 'error' | 'warning';
  readonly code: string;
  readonly path: string;
  readonly message: string;
}

/** Semantic validation beyond shape: identity, unique ids, graph closure. */
export function validateAgentSpec(spec: AgentSpec): ValidationIssue[] {
  if (isGraphAgentSpec(spec)) return validateGraphDefinition(spec);
  const issues: ValidationIssue[] = [];
  const error = (code: string, path: string, message: string) =>
    issues.push({ severity: 'error', code, path, message });
  const warning = (code: string, path: string, message: string) =>
    issues.push({ severity: 'warning', code, path, message });

  if (spec.apiVersion !== AGENT_API_VERSION)
    error('spec_api_version', 'apiVersion', `apiVersion must be ${AGENT_API_VERSION}`);
  if (spec.kind !== AGENT_KIND) error('spec_kind', 'kind', `kind must be ${AGENT_KIND}`);
  if (spec.metadata.key.trim() === '')
    error('metadata_key_required', 'metadata.key', 'metadata.key is required');
  if (localizedAsset(spec.metadata, 'zh-CN').name.trim() === '')
    error('metadata_name_required', 'metadata.name', 'metadata.name is required');
  if (spec.instructions.system.trim() === '')
    warning('instructions_empty', 'instructions.system', 'system instruction is empty');

  const seen = (kind: string) => {
    const ids = new Set<string>();
    return (id: string, path: string) => {
      if (id.trim() === '') error(`${kind}_id_required`, path, `${kind} id is required`);
      else if (ids.has(id)) error(`${kind}_id_duplicate`, path, `duplicate ${kind} id '${id}'`);
      ids.add(id);
    };
  };
  const nodeId = seen('node');
  const nodeIds = new Set<string>();
  spec.graph.nodes.forEach((node, i) => {
    nodeId(node.id, `graph.nodes[${i}].id`);
    nodeIds.add(node.id);
    if (node.kind.trim() === '')
      error('node_kind_required', `graph.nodes[${i}].kind`, 'node kind is required');
  });
  spec.graph.controlEdges.forEach((edge, i) => {
    if (!nodeIds.has(edge.from))
      error('edge_from_dangling', `graph.controlEdges[${i}].from`, `no node '${edge.from}'`);
    if (!nodeIds.has(edge.to))
      error('edge_to_dangling', `graph.controlEdges[${i}].to`, `no node '${edge.to}'`);
  });

  const triggerId = seen('trigger');
  spec.triggerContract.triggers.forEach((trigger, i) => {
    triggerId(trigger.id, `triggerContract.triggers[${i}].id`);
    const payload: Record<string, unknown> = {
      http: trigger.http,
      schedule: trigger.schedule,
      event: trigger.event,
      queue: trigger.queue,
      webhook: trigger.webhook
    };
    const needsPayload = trigger.kind in payload;
    if (needsPayload && payload[trigger.kind] === null)
      error(
        'trigger_payload_missing',
        `triggerContract.triggers[${i}].${trigger.kind}`,
        `kind '${trigger.kind}' requires its ${trigger.kind} block`
      );
  });

  const slotId = seen('state_slot');
  spec.stateContract.slots.forEach((slot, i) => slotId(slot.id, `stateContract.slots[${i}].id`));
  const bindingId = seen('plugin_binding');
  spec.pluginBindings.forEach((binding, i) => {
    bindingId(binding.id, `pluginBindings[${i}].id`);
    if (binding.pluginDependencyId.trim() === '')
      error(
        'plugin_dependency_required',
        `pluginBindings[${i}].pluginDependencyId`,
        'pluginDependencyId is required'
      );
  });
  const surfaceId = seen('experience_surface');
  spec.experience.surfaces.forEach((surface, i) =>
    surfaceId(surface.id, `experience.surfaces[${i}].id`)
  );
  const dependencyId = seen('dependency');
  spec.dependencyRequirements.forEach((dependency, i) => {
    dependencyId(dependency.id, `dependencyRequirements[${i}].id`);
    if (dependency.revisionDigest !== '' && !DIGEST_PATTERN.test(dependency.revisionDigest))
      error(
        'dependency_digest_invalid',
        `dependencyRequirements[${i}].revisionDigest`,
        'revisionDigest must be sha256:<64 hex> or empty'
      );
  });
  if (spec.conversation?.followUp?.enabled && spec.conversation.followUp.instruction.trim() === '')
    error(
      'follow_up_instruction_required',
      'conversation.followUp.instruction',
      'enabled follow-up requires an instruction'
    );
  return issues;
}

/** Canonical form for revision pins / construction: zero-error specs only. */
export function canonicalizeSpec(spec: AgentSpec): CanonicalSpec {
  const errors = validateAgentSpec(spec).filter((issue) => issue.severity === 'error');
  if (errors.length > 0) {
    throw new Error(
      `agent spec is not canonicalizable: ${errors.map((issue) => issue.code).join(', ')}`
    );
  }
  return canonicalOf(spec);
}

/** Empty starting draft for a newly created agent. */
export function defaultAgentSpec(name: string): LegacyAgentSpec {
  return legacyAgentSpecSchema.parse({
    apiVersion: AGENT_API_VERSION,
    kind: AGENT_KIND,
    metadata: {
      key:
        name
          .trim()
          .toLowerCase()
          .replace(/[^a-z0-9-]+/g, '-') || 'agent',
      name
    }
  });
}
