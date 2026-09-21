import type { RunSubmit } from '@keeco/contracts';
import { runBudgetSchema } from '@keeco/contracts';
import type {
  DispatchRevalidation,
  DispatchRefusal,
  ExecutionBinding,
  ExecutionPrincipal,
  SubmissionRefusal,
  SubmissionResolution
} from './binding.js';
import {
  BINDING_COMPILER_VERSION,
  buildExecutionBinding,
  isBindingIntact,
  modelSemanticDigest
} from './binding.js';
import type {
  BoundAgent,
  BoundModel,
  BoundSkill,
  BoundTool,
  ServiceScopeCeiling,
  TargetRequirements
} from './binding.js';
import type { SubmissionResolver, DispatchRevalidator } from './resolver.js';
import { DEFAULT_RUN_BUDGET } from '../service.js';
import {
  MODEL_CAPABILITY_ID,
  PLUGIN_CAPABILITY_PREFIX,
  admissibleCapabilityTarget,
  pluginCapabilityId,
  type ExecutionTarget
} from './target.js';
import type { DispatchClaim, RunScope } from '../store/port.js';

/**
 * E01 production execution-binding authority — the DOMAIN admission compiler
 * shared by every transport (HTTP submission, WS commands, worker recovery).
 * It lives in the agent-runtime package (not the API) so all consumers see the
 * same facts; the API layer keeps principal extraction, error mapping and
 * dependency assembly only.
 *
 * The authority composes READ services of the owning domains through
 * deliberately structural ports: the real services satisfy them as-is, tests
 * stub them without a database, and this module never reaches into another
 * domain's private state or acquires a package dependency on it.
 *
 * Fail-closed everywhere (E01 round-4): a missing model authority refuses
 * every authenticated submission — the development echo stand-in exists only
 * in the documented trusted-local profile (no identity, no resolver), never
 * as an automatic downgrade of an authenticated deployment. Release
 * configuration is honored, not ignored: an installed agent whose spec
 * declares model/skill/plugin dependencies executes exactly those revisions
 * or is refused.
 */

// ---------------------------------------------------------------------------
// Structural read ports
// ---------------------------------------------------------------------------

/** What the authority needs from identity (account liveness). */
export interface AuthorityAccountView {
  readonly status: string;
}

export interface AccountAuthority {
  /** Account row or null; throws when the authority itself fails. */
  userById(userId: string): Promise<AuthorityAccountView | null>;
}

/**
 * E01 round-5: service subjects are NOT bootstrap-minted by default. A
 * protocol-external service account (A2A, scheduler, future workers) must be
 * authorized by a real service-account authority; when none is wired every
 * service-kind subject is refused explicitly instead of silently passing as a
 * "documented" bootstrap user.
 *
 * E01 round-9 (C3 / P01c §4): the port is SCOPE-AWARE — the read is
 * tenant-bound and returns the account's current five-dim scope ceiling, and
 * a credential-liveness probe answers whether the sealed non-secret
 * credential reference still authorizes the account. Identity's
 * `ServiceAccountAuthority.read({tenantId, subjectId})` satisfies `read`
 * structurally as-is; `isCredentialActive` is composed at the API edge over
 * the gateway key store's tenant-scoped `findById`.
 */
export interface AuthorityServiceAccountView extends ServiceScopeCeiling {
  readonly status: string;
}

export interface ServiceAccountLivenessAuthority {
  /**
   * Same-tenant service-account facts (status + current scope ceiling), or
   * null when unknown; throws when the authority itself fails.
   */
  read(input: {
    readonly tenantId: string;
    readonly subjectId: string;
  }): Promise<AuthorityServiceAccountView | null>;
  /**
   * Credential liveness by the binding's SEALED non-secret reference: false
   * once revoked/deleted/expired or no longer bound to this account. Machine-
   * authorized bindings require this probe — when a deployment wires the
   * account read but cannot probe credentials, machine-credential runs fail
   * closed instead of passing un-revalidated.
   */
  isCredentialActive(input: {
    readonly tenantId: string;
    readonly subjectId: string;
    readonly credentialRef: string;
  }): Promise<boolean>;
}

/**
 * The release configuration view of an installed agent: the installation →
 * release → revision → candidate → decision chain plus the canonical spec and
 * the durable candidate-configuration resolution (model/skill/plugin pins).
 * Field names mirror the agent-platform domain so its records satisfy the
 * structural shapes directly.
 */
export interface ReleaseSpecView {
  readonly executionRequirements: {
    readonly networkPolicy: string;
    readonly deploymentTarget: string;
    readonly sandboxProvider: string;
  };
  readonly pluginBindings: readonly {
    readonly id: string;
    readonly pluginDependencyId: string;
    readonly operations: readonly string[];
  }[];
  readonly dependencyRequirements: readonly {
    readonly id: string;
    readonly kind: string;
    readonly revisionDigest: string;
  }[];
}

export interface ReleaseConfigurationView {
  /** Dependency id → catalog model selected by the durable closure. */
  readonly models: readonly { readonly dependencyId: string; readonly modelId: string }[];
  /** Dependency id → pinned skill revision (agent-platform dependency pin). */
  readonly skills: readonly {
    readonly dependencyId: string;
    readonly revisionId: string;
    readonly revisionDigest: string;
  }[];
  /** Dependency id → resolved plugin (agent-platform candidate resolution). */
  readonly plugins: readonly {
    readonly dependencyId: string;
    readonly pluginKey: string;
    readonly definitionRevisionDigest: string;
    readonly allowedOperations: readonly string[];
  }[];
}

export interface InstalledReleaseView {
  readonly installation: {
    readonly id: string;
    readonly version: number;
    readonly releaseId: string;
  };
  readonly release: {
    readonly id: string;
    readonly revisionId: string;
    readonly revisionDigest: string;
  };
  readonly revision: {
    readonly id: string;
    readonly revisionDigest: string;
    readonly candidateId: string | null;
  };
  readonly candidate: {
    readonly id: string;
    readonly candidateDigest: string;
    readonly behaviorDigest: string;
    readonly compilerVersion: string;
  };
  readonly decision: { readonly id: string };
  readonly spec: ReleaseSpecView;
  /** Durable candidate-configuration resolution; null when none exists. */
  readonly configuration: ReleaseConfigurationView | null;
}

export interface AgentPinAuthority {
  /**
   * Resolves the installed release of an agent, honoring the installation's
   * releaseId pin and proving the whole digest chain. Throws an error carrying
   * a domain `code` property on typed failure.
   */
  resolveInstalledRelease(input: {
    tenantId: string;
    agentId: string;
  }): Promise<InstalledReleaseView>;
}

/** Typed model-authority failure → lean refusal reasons. */
export type ModelAuthorityFailure =
  'model_not_authorized' | 'model_unavailable' | 'authority_failed';

export class ModelAuthorityError extends Error {
  constructor(
    readonly code: ModelAuthorityFailure,
    message: string
  ) {
    super(message);
    this.name = 'ModelAuthorityError';
  }
}

/** The non-secret semantics of one authorized model resolution. */
export interface ResolvedModelView {
  readonly modelCatalogId: string;
  readonly routeId: string;
  readonly providerId: string;
  readonly routeProtocol: string;
  readonly upstreamModelId: string;
  readonly providerBaseUrl: string;
}

/**
 * The model authority: catalog lookup + authorization policy. Implemented by
 * an adapter over the model-gateway (this package must not depend on it —
 * model-gateway already depends on agent-runtime for the provider client).
 */
export interface ModelAuthority {
  /** Resolves and authorizes one identifier for a principal. */
  resolveAuthorized(
    principal: { tenantId: string; userId: string },
    identifier: string
  ): Promise<ResolvedModelView>;
  /** The principal's default model identifier, or null when none resolves. */
  defaultIdentifier(principal: { tenantId: string; userId: string }): Promise<string | null>;
}

/**
 * Verified skill revision view: the digests the skills domain guarantees.
 * `entryContentDigest` is the byte digest of the entry instruction document —
 * sha256 of the v1 inline instructionTemplate, or the v2 SKILL.md asset's
 * contentDigest — recomputed by the adapter from the stored manifest.
 */
export interface SkillRevisionView {
  readonly skillId: string;
  readonly status: string;
  readonly revoked: boolean;
  readonly sourceDigest: string;
  readonly manifestDigest: string | null;
  readonly entryContentDigest: string | null;
}

/**
 * Verified instruction CONTENT for assembly (E01 round-5): the entry document
 * the run actually executes — the v1 inline instructionTemplate, or the v2
 * entry asset bytes read through the authorized artifact plane with content,
 * size and closure digests re-verified at read time. Digests must equal the
 * revision view's; a mismatch is a refusal, never silently assembled bytes.
 */
export interface SkillInstructionView {
  readonly manifestDigest: string;
  readonly entryContentDigest: string;
  readonly schemaVersion: string;
  /** Verified entry document bytes as UTF-8 text (verbatim). */
  readonly text: string;
}

export interface SkillAuthority {
  /** Revision view; throws when the lookup itself fails. */
  getRevision(tenantId: string, revisionId: string): Promise<SkillRevisionView>;
  /**
   * Verified instruction content; throws (code-carrying) when the authority
   * fails or the bytes are missing/unverifiable — metadata being 'ready' is
   * never accepted as a substitute for actually reading the bytes.
   */
  getInstruction(
    tenantId: string,
    revisionId: string,
    /** E01 round-7: dispatch-time cancellation, relayed to the byte read. */
    context?: { signal?: AbortSignal }
  ): Promise<SkillInstructionView>;
}

export interface PluginInstallationView {
  readonly id: string;
  readonly packageId: string;
  readonly controlVersion: number;
  readonly desiredState: string;
  readonly observedState: string;
  readonly revokedAt: string | null;
}

export interface PluginPackageView {
  readonly id: string;
  readonly packageKey: string;
  readonly version: string;
  readonly digest: string;
  readonly status: string;
}

export interface PluginAuthority {
  listInstallations(tenantId: string): Promise<PluginInstallationView[]>;
  listPackages(tenantId: string): Promise<PluginPackageView[]>;
}

export interface ExecutionBindingAuthorityDeps {
  /** Account liveness; null = identity unavailable, every run refuses. */
  readonly account: AccountAuthority | null;
  /**
   * Service-account authorization (E01 round-5/9); null = no service profile
   * is wired and every service-kind subject is refused (P25b/P01c).
   */
  readonly services: ServiceAccountLivenessAuthority | null;
  /** Installed-agent release pins; null = no agent runs. */
  readonly agents: AgentPinAuthority | null;
  /**
   * REQUIRED (E01 round-4): null refuses every submission. An authenticated
   * deployment without a model authority must never fall back to the echo
   * dev stand-in.
   */
  readonly model: ModelAuthority | null;
  /** Skill revision reads; null = pinned-skill runs refuse. */
  readonly skills: SkillAuthority | null;
  /** Plugin installation reads; null = plugin-backed runs refuse. */
  readonly plugins: PluginAuthority | null;
  /** The SAME target instances the dispatcher executes on. */
  readonly targets: readonly ExecutionTarget[];
  readonly scope: RunScope;
}

// ---------------------------------------------------------------------------
// Refusal plumbing
// ---------------------------------------------------------------------------

interface Refusal<R extends SubmissionRefusal | DispatchRefusal> {
  readonly ok: false;
  readonly reason: R;
  readonly message: string;
}

type FactRefusal = Refusal<SubmissionRefusal>;
type FactOutcome = { readonly ok: true } | FactRefusal;

// ---------------------------------------------------------------------------
// The authority
// ---------------------------------------------------------------------------

export class ExecutionBindingAuthority implements SubmissionResolver, DispatchRevalidator {
  constructor(private readonly deps: ExecutionBindingAuthorityDeps) {}

  async resolveForSubmission(input: {
    readonly submission: RunSubmit;
    readonly principal: ExecutionPrincipal | null;
    readonly scope: RunScope;
    readonly agent: { agentId: string; installationId: string } | null;
    readonly existing: ExecutionBinding | null;
  }): Promise<SubmissionResolution> {
    const { submission, principal, scope, agent, existing } = input;
    if (!principal)
      return refuse('principal_missing', 'runs execute only under a server-derived principal');
    if (principal.tenantId !== scope.tenantId || principal.workspaceId !== scope.workspaceId)
      return refuse(
        'principal_missing',
        'the authenticated principal does not belong to this run scope'
      );
    // Inheritance (retry / waiting_input resume / recovery / branch rebuild):
    // REVALIDATE the sealed binding and cross-check the continuation's
    // principal/agent against the sealed ones (E01 round-4) — never re-resolve,
    // and never let a different principal or agent adopt an accepted request.
    if (existing) {
      const inheritance = this.inheritanceRefusal(existing, principal, scope, agent);
      if (inheritance) return inheritance;
      const verified = await this.verifyBindingFacts(existing, null);
      return verified.ok ? { ok: true, binding: existing } : verified;
    }

    if (!this.deps.model)
      return refuse(
        'missing_service',
        'model authority unavailable; authenticated runs are refused rather than executing unbound'
      );

    const account = await this.accountRefusal(principal);
    if (account) return account;

    let boundAgent: BoundAgent | null = null;
    let targetRequirements: TargetRequirements = {
      networkPolicy: null,
      deploymentTarget: null,
      sandboxProvider: null
    };
    let releaseModelIdentifier: string | null = null;
    let releaseSkills: BoundSkill[] = [];
    let releaseTools: BoundTool[] = [];
    if (agent) {
      const release = await this.resolveRelease(scope, agent);
      if (!release.ok) return release;
      boundAgent = release.agent;
      targetRequirements = release.requirements;
      releaseModelIdentifier = release.modelIdentifier;
      releaseSkills = release.skills;
      releaseTools = release.tools;
    }

    // E01 round-5: the SEALED tool facts are the run's entire tool surface —
    // for installed-agent runs exactly what the published configuration
    // authorizes (a request `tools` entry may only name a subset, never widen
    // it); for free runs exactly the wire-declared capabilities.
    let sealedTools = releaseTools;
    if (agent) {
      const widened = (submission.tools ?? []).filter(
        (capability) => !releaseTools.some((tool) => tool.capability === capability)
      );
      if (widened.length > 0)
        return refuse(
          'unknown_capability',
          `requested tool(s) ${widened.join(', ')} are not part of the installed release's authorized configuration; refusing instead of widening the published tool surface`
        );
    } else {
      const tools = this.toolFacts(submission.tools ?? [], targetRequirements);
      if (!tools.ok) return tools;
      sealedTools = tools.tools;
    }

    const model = await this.modelFact(principal, releaseModelIdentifier);
    if (!model.ok) return model;

    try {
      const binding = buildExecutionBinding({
        principal,
        agent: boundAgent,
        model: model.model,
        tools: sealedTools,
        skills: releaseSkills,
        // Same merge the run ledger will enforce (DEFAULT_RUN_BUDGET is the
        // shared constant) so the sealed budget equals the accepted budget.
        budget: runBudgetSchema.parse({
          ...DEFAULT_RUN_BUDGET,
          ...(submission.budget ?? {})
        }),
        targetRequirements,
        compilerVersion: BINDING_COMPILER_VERSION
      });
      return { ok: true, binding };
    } catch (error) {
      return refuse(
        'missing_service',
        `binding construction failed; run refused (${
          error instanceof Error ? error.message : 'invalid facts'
        })`
      );
    }
  }

  async revalidateForDispatch(claim: DispatchClaim): Promise<DispatchRevalidation> {
    const binding = claim.run.binding;
    if (!binding)
      return refuse(
        'missing_binding',
        'claimed run carries no execution binding; dispatch refused'
      );
    return this.verifyBindingFacts(binding, claim.command.capabilityId);
  }

  // -- inheritance ---------------------------------------------------------

  /**
   * A sealed binding may only be inherited by ITS OWN principal, scope and
   * agent pin. The inputs are server-derived, but the authorization boundary
   * still proves it: a continuation under a different principal, scope or
   * agent is drift, not a legitimate retry.
   */
  private inheritanceRefusal(
    binding: ExecutionBinding,
    principal: ExecutionPrincipal,
    scope: RunScope,
    agent: { agentId: string; installationId: string } | null
  ): FactRefusal | null {
    if (
      binding.principal.tenantId !== principal.tenantId ||
      binding.principal.workspaceId !== principal.workspaceId ||
      binding.principal.subject.kind !== principal.subject.kind ||
      binding.principal.subject.id !== principal.subject.id
    )
      return refuse(
        'principal_missing',
        'the sealed binding belongs to a different principal; cross-principal continuation is refused'
      );
    if (
      binding.principal.tenantId !== scope.tenantId ||
      binding.principal.workspaceId !== scope.workspaceId
    )
      return refuse(
        'principal_missing',
        'the sealed binding does not belong to this run scope; cross-scope continuation is refused'
      );
    const sealed = binding.agent;
    if (agent) {
      if (
        !sealed ||
        sealed.agentId !== agent.agentId ||
        sealed.installationId !== agent.installationId
      )
        return refuse(
          'agent_pin_drift',
          'the continuation agent pin does not match the sealed binding; refusing instead of re-binding'
        );
    } else if (sealed)
      return refuse(
        'agent_pin_drift',
        'the sealed binding pins an agent but the continuation declares none'
      );
    return null;
  }

  // -- shared fact core ----------------------------------------------------

  /**
   * Both gates share this core: closure integrity, account status, declared
   * capability membership, agent pin liveness, model route semantics, skill
   * revisions, plugin installations — first refusal wins and every refusal
   * means zero external calls.
   */
  private async verifyBindingFacts(
    binding: ExecutionBinding,
    capabilityId: string | null
  ): Promise<FactOutcome> {
    if (!isBindingIntact(binding))
      return refuse(
        'binding_digest_drift',
        'stored binding failed closure-digest verification; refusing instead of re-resolving'
      );
    const account = await this.accountRefusal(binding.principal);
    if (account) return account;
    if (
      capabilityId !== null &&
      capabilityId !== MODEL_CAPABILITY_ID &&
      !binding.tools.some((tool) => tool.capability === capabilityId)
    )
      return refuse(
        'unknown_capability',
        `capability ${capabilityId} is not part of the sealed binding`
      );
    const agent = await this.agentPinRefusal(binding);
    if (agent.refusal) return agent.refusal;
    const model = await this.modelDriftRefusal(binding);
    if (model) return model;
    const skills = await this.skillsRefusal(binding);
    if (skills) return skills;
    return (await this.pluginsRefusal(binding, agent.release)) ?? { ok: true };
  }

  /**
   * Disabled, deleted or unprovable accounts block submission and every call.
   *
   * E01 round-9 (C3): a machine-authorized service subject additionally
   * re-proves its CREDENTIAL (the sealed non-secret reference must still be
   * live and bound to this account) and its SCOPE CEILING (the account's
   * CURRENT five-dim arrays must still COVER the ceiling accepted at
   * submission — a later widening never expands the run, a narrowing refuses
   * every not-yet-started call). Refusals here fail the call/run only: the
   * ledger's history and already-settled side-effect facts are never erased.
   */
  private async accountRefusal(principal: ExecutionPrincipal): Promise<FactRefusal | null> {
    if (principal.subject.kind === 'service') {
      // E01 round-5: service subjects are NOT free passes. The documented
      // trusted-local profile never reaches this authority (it has no
      // resolver); anything service-kind arriving here is a protocol-external
      // service account and must be authorized by a real service-account
      // authority (P25b/P01c). None wired = explicit refusal.
      if (!this.deps.services)
        return refuse(
          'missing_service',
          'service principals require the service-account authority (P25b/P01c); none is wired, refusing instead of treating service subjects as bootstrap-minted users'
        );
      let service: AuthorityServiceAccountView | null;
      try {
        service = await this.deps.services.read({
          tenantId: principal.tenantId,
          subjectId: principal.subject.id
        });
      } catch {
        return refuse(
          'missing_service',
          'service-account authority failed; run refused (fail closed)'
        );
      }
      if (!service || service.status !== 'active')
        return refuse('account_disabled', 'the service account is no longer active');
      const machine = principal.machine ?? null;
      if (machine === null) return null;
      // Machine-authorized: the credential must still be provable AND live.
      if (typeof this.deps.services.isCredentialActive !== 'function')
        return refuse(
          'missing_service',
          'machine-authorized service principals require credential-liveness revalidation; the wired authority cannot probe credentials, refusing instead of passing un-revalidated'
        );
      let active: boolean;
      try {
        active = await this.deps.services.isCredentialActive({
          tenantId: principal.tenantId,
          subjectId: principal.subject.id,
          credentialRef: machine.credentialRef
        });
      } catch {
        return refuse(
          'missing_service',
          'credential-liveness probe failed; run refused (fail closed)'
        );
      }
      if (!active)
        return refuse(
          'credential_revoked',
          `credential ${machine.credentialRef} no longer authorizes this service account; new calls refused while history and settled effects stay in the ledger`
        );
      if (machine.scopeCeiling !== null) {
        const narrowed = uncoveredScopeDimensions(machine.scopeCeiling, service);
        if (narrowed.length > 0)
          return refuse(
            'account_scope_narrowed',
            `the service account's current scope no longer covers the ceiling accepted at submission (${narrowed.join('/')}); new calls refused instead of executing outside the accepted authorization`
          );
      }
      return null;
    }
    if (!this.deps.account)
      return refuse('missing_service', 'identity authority unavailable; run refused (fail closed)');
    let account: AuthorityAccountView | null;
    try {
      account = await this.deps.account.userById(principal.subject.id);
    } catch {
      return refuse('missing_service', 'identity authority failed; run refused (fail closed)');
    }
    if (!account || account.status !== 'active')
      return refuse('account_disabled', 'the submitting account is no longer active');
    return null;
  }

  // -- release resolution (submission) ---------------------------------------

  /**
   * Fresh release resolution: the installation's releaseId pin decides which
   * release executes (never the latest live one), proven through the digest
   * chain, then the RELEASE CONFIGURATION is honored (E01 round-4): the model
   * identifier comes from the durable configuration closure when the spec
   * declares a model dependency; skill dependencies become verified skill
   * pins; plugin bindings become plugin-backed tool facts with exactly the
   * spec's operations. Anything the config declares but the platform cannot
   * prove refuses the run — configuration is never silently ignored.
   */
  private async resolveRelease(
    scope: RunScope,
    agent: { agentId: string; installationId: string }
  ): Promise<
    | FactRefusal
    | {
        readonly ok: true;
        readonly agent: BoundAgent;
        readonly requirements: TargetRequirements;
        readonly modelIdentifier: string | null;
        readonly skills: BoundSkill[];
        readonly tools: BoundTool[];
      }
  > {
    if (!this.deps.agents)
      return refuse(
        'missing_service',
        'agent authority unavailable; installed-agent runs are refused'
      );
    let release: InstalledReleaseView;
    try {
      release = await this.deps.agents.resolveInstalledRelease({
        tenantId: scope.tenantId,
        agentId: agent.agentId
      });
    } catch (error) {
      return this.mapLifecycleRefusal(error);
    }
    if (release.installation.id !== agent.installationId)
      return refuse(
        'agent_pin_drift',
        `the pinned installation ${agent.installationId} is no longer the installed one; refusing instead of executing a different installation`
      );

    const spec = release.spec;
    const requirements: TargetRequirements = {
      networkPolicy: spec.executionRequirements.networkPolicy,
      deploymentTarget: spec.executionRequirements.deploymentTarget,
      sandboxProvider:
        spec.executionRequirements.sandboxProvider === ''
          ? null
          : spec.executionRequirements.sandboxProvider
    };
    const modelDeps = spec.dependencyRequirements.filter((dep) => dep.kind === 'model');
    const skillDeps = spec.dependencyRequirements.filter((dep) => dep.kind === 'skill');
    const pluginDeps = spec.dependencyRequirements.filter((dep) => dep.kind === 'plugin');

    let modelIdentifier: string | null = null;
    if (modelDeps.length > 0) {
      const resolved = await this.releaseModelIdentifier(modelDeps, release.configuration);
      if (!resolved.ok) return resolved;
      modelIdentifier = resolved.identifier;
    }
    const skills = await this.releaseSkills(skillDeps, release.configuration, scope.tenantId);
    if (!skills.ok) return skills;
    const tools = await this.releaseTools(
      spec,
      pluginDeps,
      release.configuration,
      scope.tenantId,
      requirements
    );
    if (!tools.ok) return tools;

    return {
      ok: true,
      agent: {
        agentId: agent.agentId,
        installationId: release.installation.id,
        installationVersion: release.installation.version,
        releaseId: release.release.id,
        revisionId: release.revision.id,
        revisionDigest: release.revision.revisionDigest,
        candidateId: release.candidate.id,
        candidateDigest: release.candidate.candidateDigest,
        behaviorDigest: release.candidate.behaviorDigest,
        decisionId: release.decision.id,
        compilerVersion: release.candidate.compilerVersion
      },
      requirements,
      modelIdentifier,
      skills: skills.skills,
      tools: tools.tools
    };
  }

  /**
   * The release's model choice: the durable configuration closure maps each
   * model dependency to an exact catalog model. Missing closure or missing
   * entry refuses — never a silent fallback to the principal default.
   */
  private async releaseModelIdentifier(
    modelDeps: readonly { id: string; kind: string; revisionDigest: string }[],
    configuration: ReleaseConfigurationView | null
  ): Promise<FactRefusal | { readonly ok: true; readonly identifier: string }> {
    if (!configuration)
      return refuse(
        'missing_service',
        'the release declares model dependencies but has no resolved configuration; run refused instead of using a default model'
      );
    const dep = modelDeps[0]!;
    const entry = configuration.models.find((model) => model.dependencyId === dep.id);
    if (!entry)
      return refuse(
        'missing_service',
        `model dependency ${dep.id} has no resolved configuration entry; run refused`
      );
    return { ok: true, identifier: entry.modelId };
  }

  /**
   * Skill pins from the release configuration, verified against the skills
   * authority: exact revision, live, ready, and digest-covered including the
   * entry content bytes (v1 template digest / v2 entry asset digest).
   */
  private async releaseSkills(
    skillDeps: readonly { id: string; kind: string; revisionDigest: string }[],
    configuration: ReleaseConfigurationView | null,
    tenantId: string
  ): Promise<FactRefusal | { readonly ok: true; readonly skills: BoundSkill[] }> {
    if (skillDeps.length === 0) return { ok: true, skills: [] };
    if (!configuration)
      return refuse(
        'missing_service',
        'the release declares skill dependencies but has no resolved configuration; run refused'
      );
    if (!this.deps.skills)
      return refuse(
        'missing_service',
        'skill authority unavailable; pinned-skill runs are refused'
      );
    const pins: BoundSkill[] = [];
    for (const dep of skillDeps) {
      const entry = configuration.skills.find((skill) => skill.dependencyId === dep.id);
      if (!entry || entry.revisionDigest !== dep.revisionDigest)
        return refuse(
          'missing_service',
          `skill dependency ${dep.id} has no matching resolved configuration entry; run refused`
        );
      let view: SkillRevisionView;
      try {
        view = await this.deps.skills.getRevision(tenantId, entry.revisionId);
      } catch {
        return refuse('skill_revoked', `skill revision ${entry.revisionId} no longer exists`);
      }
      const refusal = this.skillViewRefusal(view);
      if (refusal) return refusal;
      // E01 round-5: metadata 'ready' is NOT executed-ready — the entry bytes
      // must actually load and digest-match before the pin is sealed, so a
      // run accepted here can always be assembled later.
      const loaded = await this.loadInstruction(
        this.deps.skills,
        tenantId,
        entry.revisionId,
        view.manifestDigest,
        view.entryContentDigest
      );
      if (!loaded.ok) return loaded;
      pins.push({
        skillId: view.skillId,
        revisionId: entry.revisionId,
        revisionSourceDigest: view.sourceDigest,
        manifestDigest: view.manifestDigest,
        entryContentDigest: view.entryContentDigest
      });
    }
    return { ok: true, skills: pins };
  }

  /** View-level skill refusal shared by submission and revalidation. */
  private skillViewRefusal(view: SkillRevisionView): FactRefusal | null {
    if (view.revoked) return refuse('skill_revoked', 'the skill revision was revoked');
    if (view.status !== 'ready')
      return refuse('skill_bytes_missing', 'the skill revision is not resolved');
    if (view.entryContentDigest === null || view.manifestDigest === null)
      return refuse(
        'skill_bytes_missing',
        'the skill revision has no verifiable entry content digest; refusing instead of executing unverified bytes'
      );
    return null;
  }

  /**
   * Loads the verified entry document ONCE and cross-checks it against the
   * pinned digests (E01 round-5). Missing bytes, bytes that fail their own
   * digest, or a manifest that drifted are refusals — never silently
   * assembled content. The returned view's `text` is exactly the verified
   * bytes; there is deliberately no second read.
   */
  private async loadInstruction(
    authority: SkillAuthority,
    tenantId: string,
    revisionId: string,
    manifestDigest: string | null,
    entryContentDigest: string | null,
    context?: { signal?: AbortSignal }
  ): Promise<{ readonly ok: true; readonly instruction: SkillInstructionView } | FactRefusal> {
    let instruction: SkillInstructionView;
    try {
      instruction = await authority.getInstruction(tenantId, revisionId, context);
    } catch (error) {
      const code = (error as { code?: unknown }).code;
      if (code === 'skill_revoked')
        return refuse(
          'skill_revoked',
          error instanceof Error ? error.message : 'the skill revision was revoked'
        );
      return refuse(
        'skill_bytes_missing',
        error instanceof Error
          ? error.message
          : `skill revision ${revisionId} has no verifiable entry bytes`
      );
    }
    if (
      instruction.manifestDigest !== manifestDigest ||
      instruction.entryContentDigest !== entryContentDigest
    )
      return refuse(
        'skill_bytes_missing',
        `skill revision ${revisionId} entry bytes no longer match the sealed digests; refusing instead of assembling unverified content`
      );
    return { ok: true, instruction };
  }

  /**
   * Plugin-backed tool facts: each spec plugin binding must have a matching
   * plugin dependency pin AND a durable candidate resolution at exactly the
   * pinned digest; the plugin-platform must hold a live installation of the
   * resolved package. The sealed operations are exactly the spec binding's
   * operations (bounded by the resolution's allowed set) — skills never widen
   * them. The capability is admitted under `plugin.<packageKey>` and must be
   * executable by a target the binding's requirements admit: a required
   * capability with no target refuses the run (never a silently narrowed
   * execution).
   */
  private async releaseTools(
    spec: ReleaseSpecView,
    pluginDeps: readonly { id: string; kind: string; revisionDigest: string }[],
    configuration: ReleaseConfigurationView | null,
    tenantId: string,
    requirements: TargetRequirements
  ): Promise<FactRefusal | { readonly ok: true; readonly tools: BoundTool[] }> {
    if (spec.pluginBindings.length === 0) return { ok: true, tools: [] };
    if (!configuration)
      return refuse(
        'missing_service',
        'the release declares plugin bindings but has no resolved configuration; run refused'
      );
    if (!this.deps.plugins)
      return refuse(
        'missing_service',
        'plugin authority unavailable; plugin-backed runs are refused'
      );
    let installations: PluginInstallationView[];
    let packages: PluginPackageView[];
    try {
      installations = await this.deps.plugins.listInstallations(tenantId);
      packages = await this.deps.plugins.listPackages(tenantId);
    } catch {
      return refuse('missing_service', 'plugin authority failed; run refused (fail closed)');
    }
    const tools: BoundTool[] = [];
    for (const binding of spec.pluginBindings) {
      const dep = pluginDeps.find((entry) => entry.id === binding.pluginDependencyId);
      if (!dep)
        return refuse(
          'missing_service',
          `plugin binding ${binding.id} has no pinned plugin dependency; run refused`
        );
      const resolution = configuration.plugins.find((entry) => entry.dependencyId === dep.id);
      if (!resolution || resolution.definitionRevisionDigest !== dep.revisionDigest)
        return refuse(
          'missing_service',
          `plugin dependency ${dep.id} has no matching resolved revision; run refused`
        );
      const excess = binding.operations.filter(
        (operation) => !resolution.allowedOperations.includes(operation)
      );
      if (excess.length > 0)
        return refuse(
          'plugin_operation_revoked',
          `plugin binding ${binding.id} declares operations outside the resolved grant (${excess.join('/')})`
        );
      const pkg = packages.find((entry) => entry.packageKey === resolution.pluginKey);
      if (!pkg || pkg.status === 'withdrawn')
        return refuse(
          'plugin_operation_revoked',
          `plugin ${resolution.pluginKey} has no live package; run refused`
        );
      const installation = installations.find(
        (entry) =>
          entry.packageId === pkg.id &&
          entry.revokedAt === null &&
          entry.desiredState === 'enabled' &&
          entry.observedState === 'active'
      );
      if (!installation)
        return refuse(
          'plugin_operation_revoked',
          `plugin ${resolution.pluginKey} has no live enabled installation; run refused`
        );
      // A required capability with no executing target is a missing capability,
      // never a silently narrowed execution (the configuration is honored or
      // the run refuses — defect 2's "never ignore config" rule). The sealed
      // capabilityVersion is the version THE ADMITTED TARGET DECLARES (E01
      // round-5, the same declaration intent/claim/execute read); the package
      // version stays a pin fact only — two different concepts.
      const capability = pluginCapabilityId(resolution.pluginKey);
      const admissible = admissibleCapabilityTarget(this.deps.targets, capability, requirements);
      if (!admissible || !admissible.capability)
        return refuse(
          'unknown_capability',
          `plugin ${resolution.pluginKey} requires capability ${capability} but no execution target satisfying the binding requirements declares it; run refused`
        );
      tools.push({
        capability,
        capabilityVersion: admissible.capability.version,
        plugin: {
          installationId: installation.id,
          installationControlVersion: installation.controlVersion,
          packageKey: pkg.packageKey,
          packageVersion: pkg.version,
          packageDigest: pkg.digest
        },
        operations: [...binding.operations]
      });
    }
    return { ok: true, tools };
  }

  /** Typed lifecycle failures → lean refusal reasons; anything else fails closed. */
  private mapLifecycleRefusal(error: unknown): FactRefusal {
    const code = (error as { code?: unknown }).code;
    const message = error instanceof Error ? error.message : 'agent authority failed';
    switch (code) {
      case 'agent_installation_not_found':
      case 'agent_installation_uninstalled':
        return refuse('installation_uninstalled', message);
      case 'agent_release_revoked':
      case 'agent_approval_revoked':
        return refuse('release_revoked', message);
      case 'agent_binding_drift':
        return refuse('agent_pin_drift', message);
      case 'agent_graph_unsupported':
        return refuse('graph_semantics_unsupported', message);
      default:
        return refuse('missing_service', 'agent authority failed; run refused (fail closed)');
    }
  }

  // -- dispatch-side liveness ------------------------------------------------

  /**
   * Dispatch-side pin liveness for a SEALED agent binding: the authority must
   * still answer exactly the pinned installation → release → revision →
   * candidate → decision chain (resolveInstalledRelease honors the
   * installation's CURRENT releaseId pin, so a re-pinned installation, a
   * revoked release or a dead approval all refuse here). installation.version
   * is a CAS counter, not identity — recorded as a fact at submission, never
   * re-matched.
   */
  private async agentPinRefusal(
    binding: ExecutionBinding
  ): Promise<{ refusal: FactRefusal | null; release: InstalledReleaseView | null }> {
    const pinned = binding.agent;
    if (!pinned) return { refusal: null, release: null };
    if (!this.deps.agents)
      return {
        refusal: refuse(
          'missing_service',
          'agent authority unavailable; pinned-agent run is refused'
        ),
        release: null
      };
    let release: InstalledReleaseView;
    try {
      release = await this.deps.agents.resolveInstalledRelease({
        tenantId: binding.principal.tenantId,
        agentId: pinned.agentId
      });
    } catch (error) {
      return { refusal: this.mapLifecycleRefusal(error), release: null };
    }
    const mismatches: string[] = [];
    if (release.installation.id !== pinned.installationId) mismatches.push('installation');
    if (release.release.id !== pinned.releaseId) mismatches.push('release');
    if (release.revision.id !== pinned.revisionId) mismatches.push('revision');
    if (release.revision.revisionDigest !== pinned.revisionDigest)
      mismatches.push('revisionDigest');
    if (release.candidate.id !== pinned.candidateId) mismatches.push('candidate');
    if (release.candidate.candidateDigest !== pinned.candidateDigest)
      mismatches.push('candidateDigest');
    if (release.candidate.behaviorDigest !== pinned.behaviorDigest)
      mismatches.push('behaviorDigest');
    if (release.decision.id !== pinned.decisionId) mismatches.push('decision');
    if (mismatches.length > 0)
      return {
        refusal: refuse(
          'agent_pin_drift',
          `the installed agent no longer matches the sealed pin (${mismatches.join('/')}); refusing instead of executing different content`
        ),
        release: null
      };
    return { refusal: null, release };
  }

  // -- model -----------------------------------------------------------------

  /**
   * Model fact at submission: the RELEASE's model when the spec pins one,
   * otherwise the principal's default (tenant preference → personal → first
   * enabled platform model), authorized through the policy and snapshotted
   * WITHOUT any credential. The semantic digest covers protocol/upstream/
   * baseUrl so later drift is detectable while pure key rotation stays
   * invisible. Never returns a null-model success: no default or no usable
   * route refuses the run.
   */
  private async modelFact(
    principal: ExecutionPrincipal,
    releaseModelIdentifier: string | null
  ): Promise<{ readonly ok: true; readonly model: BoundModel } | FactRefusal> {
    if (!this.deps.model)
      return refuse(
        'missing_service',
        'model authority unavailable; authenticated runs are refused rather than executing unbound'
      );
    const subject = { tenantId: principal.tenantId, userId: principal.subject.id };
    let identifier: string | null = releaseModelIdentifier;
    if (identifier === null) {
      try {
        identifier = await this.deps.model.defaultIdentifier(subject);
      } catch {
        return refuse('missing_service', 'model authority failed; run refused (fail closed)');
      }
    }
    if (!identifier)
      return refuse(
        'model_unavailable',
        'no enabled default model resolves for this principal; runs are refused rather than unbound'
      );
    const resolved = await this.resolveModelFact(this.deps.model, subject, identifier);
    if (!resolved.ok) return resolved;
    return { ok: true, model: resolved.model };
  }

  /** Re-resolves the pinned identifier and compares SEMANTIC digests. */
  private async modelDriftRefusal(binding: ExecutionBinding): Promise<FactRefusal | null> {
    const pinned = binding.model;
    if (!pinned) return null;
    if (!this.deps.model)
      return refuse(
        'missing_service',
        'model authority unavailable; a pinned model run cannot be verified and is refused'
      );
    const subject = {
      tenantId: binding.principal.tenantId,
      userId: binding.principal.subject.id
    };
    const resolved = await this.resolveModelFact(this.deps.model, subject, pinned.identifier);
    if (!resolved.ok) return resolved;
    if (resolved.model.semanticDigest !== pinned.semanticDigest)
      return refuse(
        'model_route_drift',
        `model ${pinned.identifier} now resolves to different route/provider semantics than the sealed binding; refusing instead of rerouting`
      );
    return null;
  }

  private async resolveModelFact(
    authority: ModelAuthority,
    subject: { tenantId: string; userId: string },
    identifier: string
  ): Promise<{ readonly ok: true; readonly model: BoundModel } | FactRefusal> {
    let view: ResolvedModelView;
    try {
      view = await authority.resolveAuthorized(subject, identifier);
    } catch (error) {
      if (error instanceof ModelAuthorityError) {
        if (error.code === 'model_not_authorized')
          return refuse(
            'model_not_authorized',
            `model ${identifier} is not available to this principal`
          );
        if (error.code === 'model_unavailable')
          return refuse('model_unavailable', `model ${identifier} has no usable route`);
      }
      return refuse('missing_service', 'model authority failed; run refused (fail closed)');
    }
    const fact = {
      identifier,
      modelCatalogId: view.modelCatalogId,
      routeId: view.routeId,
      providerId: view.providerId,
      routeProtocol: view.routeProtocol,
      upstreamModelId: view.upstreamModelId,
      providerBaseUrl: view.providerBaseUrl
    };
    return { ok: true, model: { ...fact, semanticDigest: modelSemanticDigest(fact) } };
  }

  // -- tools / skills / plugins (wire + dispatch) -----------------------------

  /**
   * Wire-declared tool authorization facts: every declared capability must be
   * executable by a target the binding's requirements admit, with the version
   * THAT target declares — the same admissible-target function the dispatcher
   * applies, so sealed facts and executed calls can never disagree.
   */
  private toolFacts(
    tools: readonly string[],
    requirements: TargetRequirements
  ): { readonly ok: true; readonly tools: BoundTool[] } | FactRefusal {
    const facts: BoundTool[] = [];
    for (const capability of tools) {
      // E01 round-5: registration is not authorization. A plugin-shaped
      // capability on a FREE run has no release configuration to grant
      // operations — sealing it would poison every later dispatch (the
      // binding revalidates plugin facts on each claim). Refuse here, at the
      // earliest gate: plugins execute only through an installed release.
      if (capability.startsWith(PLUGIN_CAPABILITY_PREFIX))
        return refuse(
          'plugin_operation_revoked',
          `plugin capability ${capability} cannot be authorized on a free run; plugin operations require an installed release configuration, and registry registration alone grants nothing`
        );
      const admissible = admissibleCapabilityTarget(this.deps.targets, capability, requirements);
      if (!admissible)
        return refuse(
          'unknown_capability',
          `no execution target satisfying the binding requirements declares ${capability}`
        );
      facts.push({
        capability,
        capabilityVersion: admissible.capability?.version ?? 'unresolved',
        plugin: null,
        operations: []
      });
    }
    return { ok: true, tools: facts };
  }

  /** Pinned skill revisions must still be live, ready and digest-identical. */
  private async skillsRefusal(binding: ExecutionBinding): Promise<FactRefusal | null> {
    if (binding.skills.length === 0) return null;
    if (!this.deps.skills)
      return refuse(
        'missing_service',
        'skill authority unavailable; pinned-skill runs are refused'
      );
    for (const pinned of binding.skills) {
      let view: SkillRevisionView;
      try {
        view = await this.deps.skills.getRevision(binding.principal.tenantId, pinned.revisionId);
      } catch {
        return refuse('skill_revoked', `skill revision ${pinned.revisionId} no longer exists`);
      }
      if (view.skillId !== pinned.skillId || view.revoked)
        return refuse('skill_revoked', `skill revision ${pinned.revisionId} was revoked`);
      const content = this.skillViewRefusal(view);
      if (content) return content;
      if (
        view.sourceDigest !== pinned.revisionSourceDigest ||
        view.manifestDigest !== pinned.manifestDigest ||
        view.entryContentDigest !== pinned.entryContentDigest
      )
        return refuse(
          'skill_revoked',
          `skill revision ${pinned.revisionId} no longer matches the sealed digests`
        );
    }
    return null;
  }

  /**
   * Pinned plugin installations must still be live at the pinned content, AND
   * (E01 round-5) the CURRENT operation grant must still cover every sealed
   * operation: narrowing or removing `configuration.plugins[*].allowedOperations`
   * after acceptance refuses dispatch — identity digests matching is not
   * authorization to keep revoked operations. `release` is the CURRENT
   * installed-release view (null only for free-run bindings, which can never
   * carry plugin pins).
   */
  private async pluginsRefusal(
    binding: ExecutionBinding,
    release: InstalledReleaseView | null
  ): Promise<FactRefusal | null> {
    const pinned = binding.tools.filter(
      (tool) => tool.plugin !== null || tool.capability.startsWith(PLUGIN_CAPABILITY_PREFIX)
    );
    if (pinned.length === 0) return null;
    if (!this.deps.plugins)
      return refuse(
        'missing_service',
        'plugin authority unavailable; plugin-backed runs are refused'
      );
    let installations: PluginInstallationView[];
    let packages: PluginPackageView[];
    try {
      installations = await this.deps.plugins.listInstallations(binding.principal.tenantId);
      packages = await this.deps.plugins.listPackages(binding.principal.tenantId);
    } catch {
      return refuse('missing_service', 'plugin authority failed; call refused (fail closed)');
    }
    for (const tool of pinned) {
      const pin = tool.plugin;
      if (pin) {
        const installation = installations.find((row) => row.id === pin.installationId);
        const pkg = packages.find((row) => row.id === installation?.packageId);
        if (
          !installation ||
          !pkg ||
          installation.revokedAt !== null ||
          installation.desiredState !== 'enabled' ||
          installation.observedState !== 'active' ||
          pkg.status === 'withdrawn' ||
          pkg.packageKey !== pin.packageKey ||
          pkg.version !== pin.packageVersion ||
          pkg.digest !== pin.packageDigest
        )
          return refuse(
            'plugin_operation_revoked',
            `plugin installation ${pin.installationId} backing ${tool.capability} is no longer live at the pinned version`
          );
      }
      // Current operation grant: the release's live configuration must still
      // authorize every sealed operation of this plugin-backed capability.
      if (tool.capability.startsWith(PLUGIN_CAPABILITY_PREFIX)) {
        const pluginKey = tool.capability.slice(PLUGIN_CAPABILITY_PREFIX.length);
        const grant = release?.configuration?.plugins.find(
          (entry) => entry.pluginKey === pluginKey
        );
        const narrowed = tool.operations.filter(
          (operation) => !grant?.allowedOperations.includes(operation)
        );
        if (!grant || narrowed.length > 0)
          return refuse(
            'plugin_operation_revoked',
            !grant
              ? `plugin ${pluginKey} no longer has a resolved operation grant; call refused`
              : `plugin ${pluginKey} operations ${narrowed.join('/')} are outside the current grant; call refused instead of executing revoked operations`
          );
      }
    }
    return null;
  }

  // -- instruction assembly (E01 round-5) -------------------------------------

  /**
   * Verified instruction content for a sealed binding's skill pins, in pin
   * order: each entry document is loaded fresh (v1 template / v2 artifact
   * bytes), digest-matched against the PINNED digests, and returned verbatim.
   * Any failure refuses — the caller must not create the model call, so
   * missing bytes, corrupt bytes and revoked revisions all mean zero model
   * requests.
   */
  async instructionsFor(
    binding: ExecutionBinding,
    context?: { signal?: AbortSignal }
  ): Promise<
    | { readonly ok: true; readonly instructions: readonly { revisionId: string; text: string }[] }
    | { readonly ok: false; readonly reason: SubmissionRefusal; readonly message: string }
  > {
    if (binding.skills.length === 0) return { ok: true, instructions: [] };
    if (!this.deps.skills)
      return {
        ok: false,
        reason: 'missing_service',
        message: 'skill authority unavailable; skill-pinned run cannot assemble instructions'
      };
    const instructions: { revisionId: string; text: string }[] = [];
    for (const pinned of binding.skills) {
      const loaded = await this.loadInstruction(
        this.deps.skills,
        binding.principal.tenantId,
        pinned.revisionId,
        pinned.manifestDigest,
        pinned.entryContentDigest,
        context
      );
      if (!loaded.ok) return { ok: false, reason: loaded.reason, message: loaded.message };
      instructions.push({ revisionId: pinned.revisionId, text: loaded.instruction.text });
    }
    return { ok: true, instructions };
  }
}

function refuse<R extends SubmissionRefusal | DispatchRefusal>(
  reason: R,
  message: string
): Refusal<R> {
  return { ok: false as const, reason, message };
}

/**
 * C3 narrowing check, per dimension, with the legacy empty-array semantics
 * (empty = unrestricted): the CURRENT ceiling must COVER the ACCEPTED one —
 * an accepted unrestricted dimension requires an unrestricted current one,
 * and an accepted restricted dimension requires the current one to be
 * unrestricted or a superset. Exact-value containment (no wildcard
 * re-interpretation): a scope entry whose string was edited is drift, and
 * drift refuses rather than guessing an equivalence.
 */
function uncoveredScopeDimensions(
  accepted: ServiceScopeCeiling,
  current: ServiceScopeCeiling
): string[] {
  const uncovered: string[] = [];
  for (const dimension of [
    'scopes',
    'endpointScope',
    'modelScope',
    'workspaceScope',
    'ipAllowlist'
  ] as const) {
    const wanted = accepted[dimension];
    const have = current[dimension];
    const covered =
      wanted.length === 0
        ? have.length === 0
        : have.length === 0 || wanted.every((entry) => have.includes(entry));
    if (!covered) uncovered.push(dimension);
  }
  return uncovered;
}
