import { createHash } from 'node:crypto';
import { newEntityId } from '@keeco/ids';
import { assertBoundGraph, modelForBoundCall, type BoundGraph } from './graph-binding.js';
import type { RunBudget } from '@keeco/contracts';
import {
  resourceIdsSchema,
  runBudgetSchema,
  modelParameterSelectionsSchema
} from '@keeco/contracts';

/**
 * E01 execution binding domain: the server-derived principal and the immutable
 * execution contract of a run. Lean contract: docs/plans/2026-09-19-e01-contract.md.
 *
 * Invariants:
 * - the principal is always derived from an authenticated server context
 *   (HTTP session, WS upgrade arbitration) or the documented trusted-local
 *   profile — never from client body fields;
 * - a binding is immutable: any semantic change produces a new bindingId and
 *   closureDigest; persisted rows are never rewritten. Inputs are deep-copied
 *   at construction so later caller-side mutation can never drift an accepted
 *   binding (readonly TS types alone do not guarantee this);
 * - credentials never enter a binding (model holds route/provider semantics
 *   only; the sealed credentialRef is deliberately excluded so pure key
 *   rotation keeps working — decryption happens at the call boundary).
 */

export const BINDING_SCHEMA_VERSION = 'execution-binding/v1';
export const BINDING_COMPILER_VERSION = 'execution-binding-compiler/v1';
export const GRAPH_BINDING_SCHEMA_VERSION = 'execution-binding/v2';
export const GRAPH_BINDING_COMPILER_VERSION = 'execution-binding-compiler/v2';

/**
 * E01 round-9 (C3 / P01c §4) plus ACP stdio (P25c) plus messaging channels
 * (P19 batch 45): the provenance vocabulary. The four legacy/user literals
 * keep their exact semantics; the two machine literals carry a
 * BoundMachineAuthorization on the principal (see below). A2A inbound
 * provenance reuses 'http-session' (user) / 'http-api-key' (machine) per the
 * P01c plan §4. `'acp-stdio'` is the host-admitted ACP Agent-role channel — a
 * local process is not itself a principal; the host grant is. It is NOT a
 * machine channel (service subjects under a durable host grant use
 * `'acp-host-grant'`). `'channel'` is the messaging-channel provenance: a
 * user resolved through the channel identity binding plane (feishu/wecom/
 * dingtalk/wechat/telegram admission), driving runs where no browser
 * connection exists — the server-side twin of the WebSocket run.start
 * trigger. Like the session literals it is a user channel: no sealed machine
 * authorization facts.
 */
export type PrincipalSource =
  | 'http-session'
  | 'ws-session'
  | 'trusted-local'
  | 'channel'
  | 'http-api-key'
  | 'acp-host-grant'
  | 'acp-stdio'
  | 'automation';

/** The machine channels: a principal from one of these always carries machine facts. */
export type MachinePrincipalSource = 'http-api-key' | 'acp-host-grant';

export const PRINCIPAL_SOURCES: readonly PrincipalSource[] = [
  'http-session',
  'ws-session',
  'trusted-local',
  'channel',
  'http-api-key',
  'acp-host-grant',
  'acp-stdio',
  'automation'
];

const MACHINE_PRINCIPAL_SOURCES: readonly MachinePrincipalSource[] = [
  'http-api-key',
  'acp-host-grant'
];

const isMachinePrincipalSource = (value: PrincipalSource): value is MachinePrincipalSource =>
  MACHINE_PRINCIPAL_SOURCES.includes(value as MachinePrincipalSource);

export interface PrincipalSubject {
  readonly kind: 'user' | 'service';
  readonly id: string;
}

/**
 * The five-dim scope ceiling of a service account (identity's
 * ServiceAccountPrincipal arrays, verbatim). Empty array = unrestricted — the
 * legacy scope semantics; this is the shape the authority can RE-READ at
 * dispatch, so it is the only ceiling a binding dares to seal.
 */
export interface ServiceScopeCeiling {
  readonly scopes: readonly string[];
  readonly endpointScope: readonly string[];
  readonly modelScope: readonly string[];
  readonly workspaceScope: readonly string[];
  readonly ipAllowlist: readonly string[];
}

/**
 * C3 non-secret machine provenance sealed with the principal (never a
 * credential: no token, no hash — the reference plus the authorization facts
 * accepted at submission time). Dispatch revalidation re-reads the CURRENT
 * account/credential state and refuses not-yet-started calls when the
 * credential was revoked or the account narrowed below the accepted ceiling;
 * history and already-settled side effects stay in the ledger untouched.
 */
export interface BoundMachineAuthorization {
  /**
   * Non-secret reference to the accepted credential/admission (gateway API key
   * id for 'http-api-key', host-admission handle id for 'acp-host-grant').
   */
  readonly credentialRef: string;
  /** The machine channel that produced this authorization. */
  readonly method: MachinePrincipalSource;
  /**
   * The service-account scope ceiling accepted AT SUBMISSION (a snapshot: a
   * later widening never expands this run, a narrowing refuses new calls).
   * null when the authorizing admission carries no account scope ceiling
   * (user-kind subjects under a host grant).
   */
  readonly scopeCeiling: ServiceScopeCeiling | null;
}

export interface ExecutionPrincipal {
  readonly tenantId: string;
  readonly workspaceId: string;
  readonly subject: PrincipalSubject;
  /**
   * Audit provenance of the authentication (which transport derived the
   * identity). NOT part of idempotency semantics: the same subject retrying
   * over HTTP after a WS submission of the same key is a duplicate, not a
   * conflict — business identity is (kind, id) only.
   */
  readonly source: PrincipalSource;
  /** Delegation provenance (one level at most), e.g. a WS command inside a collaboration. */
  readonly delegatedBy: { source: PrincipalSource; subject: PrincipalSubject } | null;
  /**
   * Machine provenance (E01 round-9 / P01c §4). Present exactly when `source`
   * is a machine channel; ABSENT on user and legacy rows so old persisted
   * principals re-digest byte-identically (stableStringify skips nothing it
   * does not see). Never fabricated from owner/process facts, and
   * delegatedBy stays null: the machine subject IS the service account.
   */
  readonly machine?: BoundMachineAuthorization | null;
}

// ---------------------------------------------------------------------------
// C3 machine-principal minting (server-private; the wire never carries these)
// ---------------------------------------------------------------------------

/** Typed mint failure — the API edge maps this to its 401/403 family. */
export class MachinePrincipalError extends Error {
  constructor(
    readonly code: 'machine_principal_invalid',
    message: string
  ) {
    super(message);
    this.name = 'MachinePrincipalError';
  }
}

const assertScopeArray = (value: readonly string[], field: string): void => {
  for (const entry of value) {
    if (typeof entry !== 'string' || entry.length < 1 || entry.length > 512)
      throw new MachinePrincipalError(
        'machine_principal_invalid',
        `machine principal: ${field} entries must be strings of 1..512 characters`
      );
  }
};

const scopeCeilingOf = (ceiling: ServiceScopeCeiling, origin: string): ServiceScopeCeiling => {
  const copy = {
    scopes: [...ceiling.scopes],
    endpointScope: [...ceiling.endpointScope],
    modelScope: [...ceiling.modelScope],
    workspaceScope: [...ceiling.workspaceScope],
    ipAllowlist: [...ceiling.ipAllowlist]
  };
  for (const field of Object.keys(copy) as (keyof ServiceScopeCeiling)[])
    assertScopeArray(copy[field], `${origin}.${field}`);
  return copy;
};

/**
 * The structural facts a verified machine credential carries (P01c C5's
 * `MachineCredential` from apps/api/src/protocol-authentication.ts satisfies
 * this shape as-is — the binding domain must not import the app, so the port
 * is structural like every other authority dependency).
 */
export interface MachineCredentialFacts {
  readonly subjectKind: 'service';
  readonly subjectId: string;
  readonly tenantId: string;
  readonly credentialId: string;
  readonly authenticationMethod: MachinePrincipalSource;
  readonly credentialScopes: Record<string, unknown>;
  readonly account: {
    readonly id: string;
    readonly status: string;
  } & ServiceScopeCeiling;
}

/**
 * C3 mint: a VERIFIED machine credential (gateway bearer key or host grant)
 * becomes the execution principal of a service subject. The caller is the
 * authenticated server edge; the facts are cross-checked here anyway because
 * provenance is a sealed fact, not a courtesy copy:
 * - the credential must be bound to the account it presents (account.id ===
 *   subjectId) and that account must be active AT MINT (the authority already
 *   re-read it; minting re-checks rather than trusting);
 * - the credential's tenant must equal the target scope's tenant;
 * - a recorded workspaceScope must still contain the target workspace
 *   (empty = unrestricted, the legacy semantics);
 * - delegatedBy is null BY SEMANTICS: the subject is the account itself, and
 *   the account owner is attribution only — delegation is never fabricated
 *   from ownership or process facts (P01c §4 provenance rules).
 */
export function principalOfMachineCredential(
  credential: MachineCredentialFacts,
  scope: { readonly tenantId: string; readonly workspaceId: string }
): ExecutionPrincipal {
  if (credential.subjectKind !== 'service')
    throw new MachinePrincipalError(
      'machine_principal_invalid',
      'machine credentials authorize service subjects only'
    );
  if (credential.account.id !== credential.subjectId)
    throw new MachinePrincipalError(
      'machine_principal_invalid',
      'the credential is not bound to the service account it presents'
    );
  if (credential.account.status !== 'active')
    throw new MachinePrincipalError(
      'machine_principal_invalid',
      'the credential is bound to an inactive service account'
    );
  if (credential.tenantId !== scope.tenantId)
    throw new MachinePrincipalError(
      'machine_principal_invalid',
      'the credential tenant does not match the target scope'
    );
  if (typeof credential.credentialId !== 'string' || credential.credentialId.length < 1)
    throw new MachinePrincipalError(
      'machine_principal_invalid',
      'the credential carries no non-secret credential reference'
    );
  const ceiling = scopeCeilingOf(credential.account, 'credential.account');
  if (ceiling.workspaceScope.length > 0 && !ceiling.workspaceScope.includes(scope.workspaceId))
    throw new MachinePrincipalError(
      'machine_principal_invalid',
      `the service account's workspace scope does not include workspace ${scope.workspaceId}`
    );
  return {
    tenantId: scope.tenantId,
    workspaceId: scope.workspaceId,
    subject: { kind: 'service', id: credential.subjectId },
    source: credential.authenticationMethod,
    delegatedBy: null,
    machine: {
      credentialRef: credential.credentialId,
      method: credential.authenticationMethod,
      scopeCeiling: ceiling
    }
  };
}

/**
 * C3 mint for the ACP host channel: a bootstrap host admission that already
 * vouched for its subject (the ACP host validates its own admission handle —
 * that validation is P25c's, not the runtime's). The grant reference and the
 * accepted scope ceiling (when the subject is a service account) are sealed
 * so dispatch revalidation can refuse on revocation/narrowing exactly like a
 * gateway-key principal.
 */
export function principalOfAcpHostGrant(
  grant: {
    readonly subject: PrincipalSubject;
    readonly tenantId: string;
    readonly grantRef: string;
    readonly scopeCeiling: ServiceScopeCeiling | null;
  },
  scope: { readonly tenantId: string; readonly workspaceId: string }
): ExecutionPrincipal {
  if (grant.tenantId !== scope.tenantId)
    throw new MachinePrincipalError(
      'machine_principal_invalid',
      'the host grant tenant does not match the target scope'
    );
  if (typeof grant.grantRef !== 'string' || grant.grantRef.length < 1)
    throw new MachinePrincipalError(
      'machine_principal_invalid',
      'the host admission carries no non-secret grant reference'
    );
  if (grant.subject.kind === 'user' && grant.scopeCeiling !== null)
    throw new MachinePrincipalError(
      'machine_principal_invalid',
      'user subjects carry no service-account scope ceiling'
    );
  const ceiling =
    grant.scopeCeiling === null ? null : scopeCeilingOf(grant.scopeCeiling, 'grant.scopeCeiling');
  if (ceiling !== null && ceiling.workspaceScope.length > 0) {
    if (!ceiling.workspaceScope.includes(scope.workspaceId))
      throw new MachinePrincipalError(
        'machine_principal_invalid',
        `the granted workspace scope does not include workspace ${scope.workspaceId}`
      );
  }
  return {
    tenantId: scope.tenantId,
    workspaceId: scope.workspaceId,
    subject: { kind: grant.subject.kind, id: grant.subject.id },
    source: 'acp-host-grant',
    delegatedBy: null,
    machine: {
      credentialRef: grant.grantRef,
      method: 'acp-host-grant',
      scopeCeiling: ceiling
    }
  };
}

/** Agent pin facts proven from agent_installations → release → revision → candidate/decision. */
export interface BoundAgent {
  readonly agentId: string;
  readonly installationId: string;
  /** Installation CAS version at resolution time (P12 installation generation). */
  readonly installationVersion: number;
  readonly releaseId: string;
  readonly revisionId: string;
  readonly revisionDigest: string;
  readonly candidateId: string;
  readonly candidateDigest: string;
  readonly behaviorDigest: string;
  /** The specific approving decision the revision was minted from. */
  readonly decisionId: string;
  readonly compilerVersion: string;
}

/**
 * Model reference snapshot — identifiers PLUS the non-secret semantics of the
 * resolved route/provider. The same routeId can change upstreamModelId or
 * protocol and the same providerId can change baseUrl, so ids alone cannot
 * pin a model. The sealed credentialRef is excluded on purpose: rotating a
 * key must not look like semantic drift.
 */
export interface BoundModel {
  readonly parameterProfileDigest?: string;
  readonly parameterProfileRevision?: string;
  readonly parameters?: import('./providers/parameters.js').ModelParameterSelections;
  /** Catalog identifier as submitted/resolved (modelId or legacy alias). */
  readonly identifier: string;
  readonly modelCatalogId: string;
  readonly routeId: string;
  readonly providerId: string;
  readonly routeProtocol: string;
  readonly upstreamModelId: string;
  readonly providerBaseUrl: string;
  /** sha256 over the semantic fields above (never the credential). */
  readonly semanticDigest: string;
}

/** sha256 over the non-secret model semantics; used at build AND revalidation. */
export function modelSemanticDigest(model: Omit<BoundModel, 'semanticDigest'>): string {
  return `sha256:${createHash('sha256')
    .update(
      JSON.stringify({
        identifier: model.identifier,
        modelCatalogId: model.modelCatalogId,
        routeId: model.routeId,
        providerId: model.providerId,
        routeProtocol: model.routeProtocol,
        upstreamModelId: model.upstreamModelId,
        providerBaseUrl: model.providerBaseUrl
      })
    )
    .digest('hex')}`;
}

export interface BoundPlugin {
  readonly installationId: string;
  /** P10 installation control_version — the actual installed generation. */
  readonly installationControlVersion: number;
  /** Exact candidate plugin resolution sealed by the published release. */
  readonly resolutionDigest?: string;
  readonly packageKey: string;
  /** Exact package revision label (legacy semver or standard content address; never 'latest'). */
  readonly packageVersion: string;
  /** P10 package content digest the installation resolves to. */
  readonly packageDigest: string;
  /**
   * Exact candidate provider closure. Optional only for historical bindings
   * and first-party executors that predate provider revisions. Standard MCP
   * candidate bindings always carry it.
   */
  readonly provider?: {
    readonly definitionRevisionDigest: string;
    readonly providerRevisionId: string;
    readonly providerRevisionDigest: string;
    readonly kind: 'platform' | 'package' | 'skill' | 'agent';
    readonly protocol: 'builtin' | 'http' | 'mcp' | 'agent';
    readonly sourceId: string;
    readonly sourceRevisionId: string;
    readonly sourceRevisionDigest: string;
    readonly interfaceSchemaDigest: string;
    readonly policyDigest: string;
  };
}

export interface BoundTool {
  readonly capability: string;
  /** Registry version recorded at resolution; 'unresolved' when undeclared. */
  readonly capabilityVersion: string;
  /** P10 plugin backing this capability; null = built-in trusted capability. */
  readonly plugin: BoundPlugin | null;
  /** Plugin operations the run may perform; skills never widen this set. */
  readonly operations: readonly string[];
  /**
   * B03: the live executor registry's epoch at seal time. Pinned dispatch
   * resolves the exact instance; absence (historical bindings) dispatches
   * against the current registration.
   */
  readonly executorEpoch?: number;
  /** B03: digest over the capability's model-facing input schema. */
  readonly schemaDigest?: string;
  /** B03: publication identity of the harness generation backing the plugin. */
  readonly publicationId?: string;
}

/**
 * Skill pin. Every digest has ONE documented source in the skills domain:
 * - revisionSourceDigest: SkillRevisionRecord.sourceDigest (source material);
 * - manifestDigest: SkillRevisionRecord.manifestDigest (canonical manifest,
 *   which for v2 Merkle-covers every asset digest);
 * - entryContentDigest: sha256 of the v1 instructionTemplate bytes, or of the
 *   v2 SKILL.md asset bytes read from artifacts — the entry document only,
 *   NOT the full closure.
 */
export interface BoundSkill {
  readonly skillId: string;
  readonly revisionId: string;
  readonly revisionSourceDigest: string;
  readonly manifestDigest: string | null;
  readonly entryContentDigest: string | null;
}

export interface TargetRequirements {
  readonly networkPolicy: string | null;
  readonly deploymentTarget: string | null;
  readonly sandboxProvider: string | null;
}

export interface ExecutionBinding {
  readonly schemaVersion: typeof BINDING_SCHEMA_VERSION | typeof GRAPH_BINDING_SCHEMA_VERSION;
  readonly bindingId: string;
  readonly createdAt: string;
  readonly principal: ExecutionPrincipal;
  readonly agent: BoundAgent | null;
  readonly model: BoundModel | null;
  /** Added only for graph executions; omission preserves historical digests. */
  readonly graph?: BoundGraph;
  readonly tools: readonly BoundTool[];
  readonly skills: readonly BoundSkill[];
  readonly budget: RunBudget;
  readonly targetRequirements: TargetRequirements;
  readonly compilerVersion: string;
  readonly closureDigest: string;
}

/**
 * ONE vocabulary across both admission gates. The drift reasons appear at
 * submission too, not just dispatch: an inherited binding (retry/resume/
 * recovery/branch rebuild) whose sealed facts no longer match the authority —
 * a moved route with the same model id, a corrupted closure digest, or an
 * installation that was re-pinned to a different release — is refused with the
 * same name instead of being re-resolved into a silently different request.
 */
export type SubmissionRefusal =
  | 'principal_missing'
  | 'missing_service'
  | 'unknown_capability'
  | 'account_disabled'
  | 'release_revoked'
  | 'installation_uninstalled'
  | 'agent_pin_drift'
  | 'model_unavailable'
  | 'model_not_authorized'
  | 'model_parameters_invalid'
  | 'model_parameter_profile_drift'
  | 'model_route_drift'
  | 'plugin_operation_revoked'
  | 'skill_revoked'
  | 'skill_bytes_missing'
  /** Session input skill selection cannot apply: the run's skill surface is
   *  owned elsewhere (installed-agent publication) or the selection itself
   *  is not sealable. */
  | 'skill_selection_unauthorized'
  | 'graph_semantics_unsupported'
  | 'binding_digest_drift'
  // E01 H1 — trusted multi-turn history admission (same vocabulary at submit
  // and at every later revalidation; a history anomaly never silently
  // succeeds as an empty-history run).
  | 'history_unavailable'
  | 'history_invalid'
  | 'history_access_denied'
  | 'history_drift'
  // E01 round-9 (C3) — machine-authorization revalidation: the accepted
  // credential was revoked, or the service account's CURRENT scope no longer
  // covers the ceiling accepted at submission. Not-yet-started calls refuse;
  // history and settled side effects stay in the ledger.
  | 'credential_revoked'
  | 'account_scope_narrowed';

export type DispatchRefusal = SubmissionRefusal | 'missing_binding';

export type SubmissionResolution =
  | { readonly ok: true; readonly binding: ExecutionBinding }
  | { readonly ok: false; readonly reason: SubmissionRefusal; readonly message: string };

export type DispatchRevalidation =
  | { readonly ok: true }
  | { readonly ok: false; readonly reason: DispatchRefusal; readonly message: string };

/**
 * Field validation reuses each field's REAL domain schema — never a new,
 * narrower rule of the binding's own. Two classes:
 *
 * 1. Row ids are system-minted (`agt_`/`ins_`/`rel_`/`rev_`/`cnd_`/`dec_`,
 *    `skl_`/`srev_`, catalog `randomUUID()` rows, `pi_<uuid>` installs):
 *    bounded [A-Za-z0-9_-], no dots or slashes.
 * 2. Opaque identifiers carry their owning domain's exact bound (opaque
 *    strings — charset rules would REJECT legal values, e.g. tenantId
 *    'local' or model alias 'org/model.v1:variant'):
 *    - tenantId/workspaceId: contracts resourceIdsSchema (1..128), the same
 *      schema the wire and config (packages/config runtime: 1..128) enforce;
 *    - subject id: identity-minted user id or config workerId (1..200);
 *    - model identifier: model-gateway modelId/legacyModelIds (1..256);
 *    - capability id: contracts capabilitySchema/runSubmit tools (1..120);
 *    - plugin packageKey (1..256) / packageVersion (1..128, 'latest'
 *      forbidden; standard packages use `content:sha256:<64 hex>` labels).
 */
const ROW_ID = /^[A-Za-z0-9][A-Za-z0-9_-]{5,127}$/;
const DIGEST = /^sha256:[0-9a-f]{64}$/;

function assertRowId(value: string, field: string): void {
  if (!ROW_ID.test(value)) throw new Error(`execution binding: ${field} malformed row id`);
}

/** Opaque bounded string; min/max come from the owning domain (see above). */
function assertOpaqueString(value: string, field: string, min: number, max: number): void {
  if (typeof value !== 'string' || value.length < min || value.length > max)
    throw new Error(
      `execution binding: ${field} must be a string of ${min}..${max} characters (domain rule)`
    );
}

function assertDigest(value: string, field: string): void {
  if (!DIGEST.test(value)) throw new Error(`execution binding: ${field} must be sha256:<64 hex>`);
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

export function bindingClosureDigest(binding: Omit<ExecutionBinding, 'closureDigest'>): string {
  return `sha256:${createHash('sha256').update(stableStringify(binding), 'utf8').digest('hex')}`;
}

export function newBindingId(): string {
  return newEntityId();
}

/**
 * Builds an immutable binding: deep-copies the caller's input (an accepted
 * binding must never alias mutable caller state), validates every field by
 * its domain rule, then seals it with the closure digest over the canonical
 * semantic content. Throws on malformed input — resolvers translate their own
 * typed failures before this point.
 */
export function buildExecutionBinding(
  input: Omit<ExecutionBinding, 'schemaVersion' | 'bindingId' | 'createdAt' | 'closureDigest'> & {
    readonly bindingId?: string;
    readonly createdAt?: string;
  }
): ExecutionBinding {
  // Deep copy first: validation and sealing must observe a private snapshot.
  const source = structuredClone(input as object) as typeof input;
  const principal = source.principal;
  // Exact reuse of the contracts schema objects — the same bounds the wire
  // contract and the runtime config ('local'/'default' defaults) live by.
  resourceIdsSchema.shape.tenantId.parse(principal.tenantId);
  resourceIdsSchema.shape.workspaceId.parse(principal.workspaceId);
  assertOpaqueString(principal.subject.id, 'principal.subject.id', 1, 200);
  // E01 round-9 (C3): the source is part of the frozen vocabulary, at BOTH
  // the principal and its (optional) delegation level.
  if (!PRINCIPAL_SOURCES.includes(principal.source))
    throw new Error(
      `execution binding: principal.source ${String(principal.source)} is not in the frozen provenance vocabulary`
    );
  if (principal.delegatedBy !== null) {
    if (!PRINCIPAL_SOURCES.includes(principal.delegatedBy.source))
      throw new Error(
        `execution binding: principal.delegatedBy.source ${String(principal.delegatedBy.source)} is not in the frozen provenance vocabulary`
      );
    assertOpaqueString(
      principal.delegatedBy.subject.id,
      'principal.delegatedBy.subject.id',
      1,
      200
    );
  }
  // Machine provenance consistency (C3): a machine-channel principal MUST
  // carry its non-secret authorization facts (source alone would dodge
  // credential/scope revalidation), they must name the SAME channel, and
  // only service subjects carry them. Legacy rows (no machine key) and user
  // principals stay valid — the field is absent, so their digests are stable.
  const machine = principal.machine ?? null;
  if (machine !== null) {
    if (!isMachinePrincipalSource(principal.source))
      throw new Error(
        'execution binding: principal.machine requires a machine-channel principal.source'
      );
    if (principal.subject.kind !== 'service')
      throw new Error('execution binding: principal.machine requires a service subject');
    if (machine.method !== principal.source)
      throw new Error(
        'execution binding: principal.machine.method must equal the principal source channel'
      );
    assertOpaqueString(machine.credentialRef, 'principal.machine.credentialRef', 1, 128);
    if (machine.scopeCeiling !== null)
      scopeCeilingOf(machine.scopeCeiling, 'principal.machine.scopeCeiling');
  } else if (isMachinePrincipalSource(principal.source)) {
    throw new Error(
      `execution binding: principal.source ${principal.source} requires sealed machine authorization facts`
    );
  }
  if (source.agent !== null) {
    const agent = source.agent;
    assertRowId(agent.agentId, 'agent.agentId');
    assertRowId(agent.installationId, 'agent.installationId');
    if (!Number.isInteger(agent.installationVersion) || agent.installationVersion < 1)
      throw new Error('execution binding: agent.installationVersion must be a positive integer');
    assertRowId(agent.releaseId, 'agent.releaseId');
    assertRowId(agent.revisionId, 'agent.revisionId');
    assertRowId(agent.candidateId, 'agent.candidateId');
    assertRowId(agent.decisionId, 'agent.decisionId');
    for (const field of ['revisionDigest', 'candidateDigest', 'behaviorDigest'] as const)
      assertDigest(agent[field], `agent.${field}`);
  }
  const checkModel = (model: BoundModel) => {
    // model-gateway modelId/legacyModelIds rule: opaque 1..256 (path/variant
    // aliases like 'org/model.v1:variant' are legal values).
    assertOpaqueString(model.identifier, 'model.identifier', 1, 256);
    for (const field of ['modelCatalogId', 'routeId', 'providerId'] as const)
      assertRowId(model[field], `model.${field}`);
    assertDigest(model.semanticDigest, 'model.semanticDigest');
    if (model.parameterProfileDigest !== undefined)
      assertDigest(model.parameterProfileDigest, 'model.parameterProfileDigest');
    if (model.parameterProfileRevision !== undefined)
      assertOpaqueString(model.parameterProfileRevision, 'model.parameterProfileRevision', 1, 128);
    if (model.parameters !== undefined) {
      modelParameterSelectionsSchema.parse(model.parameters);
      if (!model.parameterProfileDigest || !model.parameterProfileRevision)
        throw new Error('execution binding: model parameters require a profile pin');
    }
    const recomputed = modelSemanticDigest(model);
    if (recomputed !== model.semanticDigest)
      throw new Error('execution binding: model.semanticDigest does not cover the model facts');
  };
  if (source.model !== null) checkModel(source.model);
  if (source.graph !== undefined) {
    if (source.agent === null || source.model !== null)
      throw new Error('execution binding: graph requires an agent and no implicit primary model');
    assertBoundGraph(source.graph, checkModel);
  }
  const seen = new Set<string>();
  for (const tool of source.tools) {
    // contracts capabilitySchema id / runSubmit tools: opaque 1..120
    // ('test.echo', 'test.side-effects' are legal values).
    assertOpaqueString(tool.capability, 'tool.capability', 1, 120);
    if (seen.has(tool.capability))
      throw new Error(`execution binding: duplicate tool ${tool.capability}`);
    seen.add(tool.capability);
    // contracts capabilitySchema version: opaque 1..40 ('unresolved' fits).
    assertOpaqueString(tool.capabilityVersion, 'tool.capabilityVersion', 1, 40);
    // B03 sealed executor facts: epoch is the live registry's snapshot
    // counter (positive integer); digests/ids follow the shared bounds.
    if (tool.executorEpoch !== undefined) {
      if (!Number.isInteger(tool.executorEpoch) || tool.executorEpoch < 1)
        throw new Error('execution binding: tool.executorEpoch must be a positive integer');
    }
    if (tool.schemaDigest !== undefined) assertDigest(tool.schemaDigest, 'tool.schemaDigest');
    if (tool.publicationId !== undefined)
      assertOpaqueString(tool.publicationId, 'tool.publicationId', 1, 128);
    if (tool.plugin !== null) {
      assertRowId(tool.plugin.installationId, 'tool.plugin.installationId');
      if (
        !Number.isInteger(tool.plugin.installationControlVersion) ||
        tool.plugin.installationControlVersion < 1
      )
        throw new Error('execution binding: plugin.installationControlVersion must be ≥ 1');
      // plugin-platform packageKey schema: opaque 1..256.
      assertOpaqueString(tool.plugin.packageKey, 'tool.plugin.packageKey', 1, 256);
      // Legacy packages use semver while the standard platform uses a full
      // content-address label (`content:sha256:<64 hex>`), hence the shared
      // binding bound is 128 rather than the legacy domain's 64.
      assertOpaqueString(tool.plugin.packageVersion, 'tool.plugin.packageVersion', 1, 128);
      if (tool.plugin.packageVersion === 'latest')
        throw new Error('execution binding: plugin.packageVersion must be explicit, never latest');
      assertDigest(tool.plugin.packageDigest, 'plugin.packageDigest');
      if (tool.plugin.resolutionDigest !== undefined)
        assertDigest(tool.plugin.resolutionDigest, 'plugin.resolutionDigest');
      const provider = tool.plugin.provider;
      if (provider) {
        assertDigest(
          provider.definitionRevisionDigest,
          'tool.plugin.provider.definitionRevisionDigest'
        );
        assertOpaqueString(
          provider.providerRevisionId,
          'tool.plugin.provider.providerRevisionId',
          1,
          256
        );
        assertDigest(
          provider.providerRevisionDigest,
          'tool.plugin.provider.providerRevisionDigest'
        );
        if (!['platform', 'package', 'skill', 'agent'].includes(provider.kind))
          throw new Error('execution binding: plugin.provider.kind is invalid');
        if (!['builtin', 'http', 'mcp', 'agent'].includes(provider.protocol))
          throw new Error('execution binding: plugin.provider.protocol is invalid');
        assertOpaqueString(provider.sourceId, 'tool.plugin.provider.sourceId', 1, 256);
        assertOpaqueString(
          provider.sourceRevisionId,
          'tool.plugin.provider.sourceRevisionId',
          1,
          256
        );
        assertDigest(provider.sourceRevisionDigest, 'tool.plugin.provider.sourceRevisionDigest');
        assertDigest(provider.interfaceSchemaDigest, 'tool.plugin.provider.interfaceSchemaDigest');
        assertDigest(provider.policyDigest, 'tool.plugin.provider.policyDigest');
      }
    }
  }
  for (const skill of source.skills) {
    assertRowId(skill.skillId, 'skill.skillId');
    assertRowId(skill.revisionId, 'skill.revisionId');
    assertDigest(skill.revisionSourceDigest, 'skill.revisionSourceDigest');
    if (skill.manifestDigest !== null) assertDigest(skill.manifestDigest, 'skill.manifestDigest');
    if (skill.entryContentDigest !== null)
      assertDigest(skill.entryContentDigest, 'skill.entryContentDigest');
  }
  const budget = runBudgetSchema.parse(source.budget);
  const base: Omit<ExecutionBinding, 'closureDigest'> = {
    schemaVersion: source.graph ? GRAPH_BINDING_SCHEMA_VERSION : BINDING_SCHEMA_VERSION,
    bindingId: source.bindingId ?? newBindingId(),
    createdAt: source.createdAt ?? new Date().toISOString(),
    principal,
    agent: source.agent,
    model: source.model,
    ...(source.graph !== undefined ? { graph: source.graph } : {}),
    tools: source.tools,
    skills: source.skills,
    budget,
    targetRequirements: source.targetRequirements,
    compilerVersion: source.graph ? GRAPH_BINDING_COMPILER_VERSION : BINDING_COMPILER_VERSION
  };
  return { ...base, closureDigest: bindingClosureDigest(base) };
}

/** Re-computes the closure digest of a persisted binding to detect drift. */
export function isBindingIntact(binding: ExecutionBinding): boolean {
  if (binding.schemaVersion === BINDING_SCHEMA_VERSION) {
    if (Object.hasOwn(binding, 'graph')) return false;
  } else if (binding.schemaVersion === GRAPH_BINDING_SCHEMA_VERSION) {
    if (
      !binding.graph ||
      binding.model !== null ||
      binding.agent === null ||
      binding.compilerVersion !== GRAPH_BINDING_COMPILER_VERSION
    )
      return false;
  } else return false;
  const { closureDigest, ...rest } = binding;
  return closureDigest === bindingClosureDigest(rest);
}

/**
 * Trusted invocation context attached to a claimed command at DISPATCH time —
 * never at intent time, because the attempt id/generation only exist once the
 * ledger claims the call (claimDispatch mints the attempt). The service
 * derives this from the claimed facts (persisted binding + fresh attempt) and
 * overlays it onto the command input it hands the target, so a value stored
 * in a (legacy or forged) call input can never impersonate it. Redelivery,
 * recovery and rewind each construct a fresh context for their own attempt —
 * an old attempt can never masquerade as a new metering subject.
 */
export interface InvocationContext {
  readonly runId: string;
  readonly callId: string;
  readonly attemptId: string;
  readonly generation: number;
  readonly bindingDigest: string | null;
  readonly principal: {
    readonly tenantId: string;
    readonly workspaceId: string;
    readonly subjectId: string;
    readonly subjectKind: 'user' | 'service';
    readonly source: PrincipalSource;
  };
  readonly modelIdentifier: string | null;
  /** Exact catalog identity from the durable binding, including on recovery. */
  readonly modelCatalogId: string | null;
  /**
   * Sealed model semantics (E01 round-4): the binding's model semanticDigest,
   * so the model client can verify — at its OWN resolution, the last one
   * before the wire — that what it just resolved is what was sealed. Closes
   * the window between dispatch revalidation and the final call.
   */
  readonly modelSemanticDigest: string | null;
  readonly modelParameterProfileDigest?: string;
  readonly modelParameters?: import('./providers/parameters.js').ModelParameterSelections;
  /** Only the verified graph node's persisted generation settings. */
  readonly modelGenerationParameters?: import('@keeco/contracts/graph-definition').ModelParameters;
  readonly agentReleaseId: string | null;
  /**
   * B03: the executor registry epoch sealed in the binding for the claimed
   * capability; PluginExecutionTarget uses it for pinned dispatch. Absent on
   * historical bindings (current-registration dispatch).
   */
  readonly executorEpoch?: number;
  /**
   * The sealed tool fact for the CLAIMED capability (E01 round-6): derived
   * from the persisted binding at dispatch time so a business execution
   * target (plugin operations) can verify the installation pin and the
   * per-call operation bound WITHOUT trusting the model payload. Null for
   * model calls and for claims whose binding sealed no such tool.
   */
  readonly tool: {
    readonly capability: string;
    readonly capabilityVersion: string;
    readonly plugin: {
      readonly installationId: string;
      readonly installationControlVersion: number;
      readonly packageKey: string;
      readonly packageVersion: string;
      readonly packageDigest: string;
      readonly provider?: NonNullable<BoundPlugin['provider']>;
    } | null;
    readonly operations: readonly string[];
    /** B03: executor registry epoch at seal time; pinned dispatch resolves it. */
    readonly executorEpoch?: number;
    /** B03: digest over the capability's model-facing input schema. */
    readonly schemaDigest?: string;
    /** B03: publication identity of the generation backing the plugin. */
    readonly publicationId?: string;
  } | null;
}

export function invocationOf(
  claim: {
    run: { binding: ExecutionBinding | null; id: string; tenantId: string; workspaceId: string };
    call: {
      id: string;
      input?: Record<string, unknown>;
      idempotencyKey?: string;
      generation?: number;
    };
    command: { capabilityId: string };
  },
  attempt: { id: string; generation: number }
): InvocationContext {
  const binding = claim.run.binding;
  const model = modelForBoundCall(binding, claim.call, claim.command.capabilityId, claim.run.id);
  const sealedTool = binding?.tools.find((tool) => tool.capability === claim.command.capabilityId);
  return {
    runId: claim.run.id,
    callId: claim.call.id,
    attemptId: attempt.id,
    generation: attempt.generation,
    bindingDigest: binding?.closureDigest ?? null,
    principal: {
      tenantId: binding?.principal.tenantId ?? claim.run.tenantId,
      workspaceId: binding?.principal.workspaceId ?? claim.run.workspaceId,
      subjectId: binding?.principal.subject.id ?? 'unbound',
      subjectKind: binding?.principal.subject.kind ?? 'service',
      source: binding?.principal.source ?? 'trusted-local'
    },
    modelIdentifier: model?.identifier ?? null,
    modelCatalogId: model?.modelCatalogId ?? null,
    modelSemanticDigest: model?.semanticDigest ?? null,
    ...(model?.parameterProfileDigest
      ? { modelParameterProfileDigest: model.parameterProfileDigest }
      : {}),
    ...(model?.parameters ? { modelParameters: model.parameters } : {}),
    ...(model?.generationParameters
      ? { modelGenerationParameters: model.generationParameters }
      : {}),
    agentReleaseId: binding?.agent?.releaseId ?? null,
    // B03: the sealed epoch rides at invocation top level so the pinned
    // dispatch in PluginExecutionTarget resolves it without re-reading the
    // tool fact (and stays null-safe for historical bindings).
    ...(sealedTool?.executorEpoch !== undefined ? { executorEpoch: sealedTool.executorEpoch } : {}),
    tool: sealedTool
      ? {
          capability: sealedTool.capability,
          capabilityVersion: sealedTool.capabilityVersion,
          plugin: sealedTool.plugin,
          operations: [...sealedTool.operations],
          ...(sealedTool.executorEpoch !== undefined
            ? { executorEpoch: sealedTool.executorEpoch }
            : {}),
          ...(sealedTool.schemaDigest !== undefined
            ? { schemaDigest: sealedTool.schemaDigest }
            : {}),
          ...(sealedTool.publicationId !== undefined
            ? { publicationId: sealedTool.publicationId }
            : {})
        }
      : null
  };
}
