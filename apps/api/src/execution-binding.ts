import { Service, type Context, type Plugin } from 'cordis';
import type { UserRecord } from '@keeco/identity';
import type { AgentLifecycleService, CandidateConfigurationService } from '@keeco/agent-platform';
import {
  instructionEntryDigest,
  type SkillArtifactAccess,
  type SkillArtifactByteStream,
  type SkillService
} from '@keeco/skills';
import {
  CatalogError,
  ProviderCredentialResolver,
  resolveAuthorizedModel,
  type ModelAccessPolicy,
  type ModelCatalogStore
} from '@keeco/model-gateway';
import {
  ExecutionBindingAuthority,
  ModelAuthorityError,
  type AccountAuthority,
  type AgentPinAuthority,
  type DispatchClaim,
  type DispatchRevalidation,
  type ExecutionBindingAuthorityDeps,
  type ExecutionPrincipal,
  type ModelAuthority,
  type ReleaseConfigurationView,
  type SkillAuthority,
  type SubmissionResolver,
  type DispatchRevalidator
} from '@keeco/agent-runtime';
import type { OuterRunPrincipal } from '@keeco/collaboration';

/**
 * E01 execution-binding ASSEMBLY (the domain compiler lives in
 * @keeco/agent-runtime's ExecutionBindingAuthority so HTTP, WS and worker
 * consumers share one admission semantics — Codex round-4). This module keeps
 * exactly what belongs to the API edge:
 * - the official Cordis plugin/service that mounts the authority on the
 *   platform runtime context (task rule 8: app.ts wires dependencies only);
 * - adapters turning the owning domains' READ services into the authority's
 *   structural ports (identity → account liveness, agent lifecycle + candidate
 *   configuration → release pins, model-gateway → authorized resolution,
 *   skills → verified revisions, plugin-platform → live installations);
 * - principal derivation from HTTP sessions / WS upgrades.
 *
 * The dispatch-time model client moved to @keeco/model-gateway
 * (createDispatchModelClient, E01 round-5) so an independent worker reuses
 * the final-resolution/seal-check rule via core imports; the API only
 * assembles its dependencies.
 *
 * Fail-closed everywhere: a missing authority refuses its runs; the echo dev
 * stand-in exists only in the trusted-local profile (no identity, no resolver).
 */

// ---------------------------------------------------------------------------
// Cordis plugin (official mounting; the authority is the domain object)
// ---------------------------------------------------------------------------

declare module 'cordis' {
  interface Context {
    executionBinding: ExecutionBindingService;
  }
}

export type ExecutionBindingDeps = ExecutionBindingAuthorityDeps;

/**
 * Thin service shell: the compile/admission logic is the domain authority in
 * the agent-runtime package; this service only mounts it on the runtime
 * context so every consumer (HTTP routes, WS commands, worker recovery)
 * resolves through the same instance.
 */
export class ExecutionBindingService
  extends Service
  implements SubmissionResolver, DispatchRevalidator
{
  private readonly authority: ExecutionBindingAuthority;

  constructor(ctx: Context, deps: ExecutionBindingDeps) {
    super(ctx, 'executionBinding');
    this.authority = new ExecutionBindingAuthority(deps);
  }

  resolveForSubmission(input: Parameters<SubmissionResolver['resolveForSubmission']>[0]) {
    return this.authority.resolveForSubmission(input);
  }

  revalidateForDispatch(claim: DispatchClaim): Promise<DispatchRevalidation> {
    return this.authority.revalidateForDispatch(claim);
  }
}

export const executionBindingPlugin: Plugin.Object<ExecutionBindingDeps> = {
  name: 'keeco-execution-binding',
  apply(ctx: Context, deps: ExecutionBindingDeps) {
    new ExecutionBindingService(ctx, deps);
  }
};

// ---------------------------------------------------------------------------
// Domain adapters (real services → structural read ports)
// ---------------------------------------------------------------------------

/** IdentityService satisfies AccountAuthority structurally (userById → status). */
export function accountAuthorityOf(identity: {
  userById(userId: string): Promise<UserRecord | null>;
}): AccountAuthority {
  return identity;
}

// ---------------------------------------------------------------------------
// E01 round-9 (C3 / P01c §4): scope-aware service-account liveness
// ---------------------------------------------------------------------------

/**
 * The account facts the runtime's machine revalidation needs — identity's
 * `ServiceAccountPrincipal` (from `ServiceAccountAuthority.read`) satisfies
 * this structurally as-is; declared locally so this adapter does not depend
 * on the runtime package's type names being current in dist.
 */
export interface ServiceAccountLivenessFacts {
  readonly status: string;
  readonly scopes: readonly string[];
  readonly endpointScope: readonly string[];
  readonly modelScope: readonly string[];
  readonly workspaceScope: readonly string[];
  readonly ipAllowlist: readonly string[];
}

/** The view shape of `@keeco/agent-runtime`'s scope-aware services port. */
export interface ServiceAccountLivenessPort {
  read(query: {
    readonly tenantId: string;
    readonly subjectId: string;
  }): Promise<ServiceAccountLivenessFacts | null>;
  isCredentialActive(input: {
    readonly tenantId: string;
    readonly subjectId: string;
    readonly credentialRef: string;
  }): Promise<boolean>;
}

/**
 * Composes the C3 services port from the two owning domains' read surfaces:
 * identity's `ServiceAccountAuthority` (scope-aware, same-tenant account
 * facts, re-read per call) and the gateway key store's tenant-scoped
 * `findById` (credential liveness by the binding's sealed NON-SECRET key
 * reference — the plaintext token is never stored, so liveness is proven by
 * the row, not by re-verifying a secret). A key counts as live while it is
 * active, unrevoked, unexpired and still bound to the SAME account; a
 * rotation-due key stays live through its overlap window (P01c rotation
 * semantics — the sweeper revokes it when the window passes).
 *
 * Wiring (root, once P01c services are assembled at bootstrap):
 * `services: serviceAccountLivenessAuthorityOf(serviceAccountAuthority, gatewayKeyStore)`
 * on the `executionBindingPlugin` deps in app.ts.
 */
export function serviceAccountLivenessAuthorityOf(
  accounts: {
    read(query: {
      readonly tenantId: string;
      readonly subjectId: string;
    }): Promise<ServiceAccountLivenessFacts | null>;
  },
  keys: {
    findById(
      tenantId: string,
      id: string
    ): Promise<
      | {
          readonly status: string;
          readonly revokedAt: string | null;
          readonly expiresAt: string | null;
          readonly serviceAccountId?: string | null;
        }
      | undefined
    >;
  },
  now: () => Date = () => new Date()
): ServiceAccountLivenessPort {
  return {
    read: (query) => accounts.read(query),
    async isCredentialActive({ tenantId, subjectId, credentialRef }) {
      const key = await keys.findById(tenantId, credentialRef);
      if (!key || key.serviceAccountId !== subjectId) return false;
      if (key.status !== 'active' || key.revokedAt !== null) return false;
      if (key.expiresAt !== null && Date.parse(key.expiresAt) <= now().getTime()) return false;
      return true;
    }
  };
}

/**
 * Agent-platform adapter: the lifecycle service proves the installation →
 * release → revision → candidate → decision chain (honoring the installation's
 * releaseId pin); the candidate-configuration service supplies the durable
 * release configuration (model/skill/plugin pins) when one exists.
 */
export function agentPinAuthorityOf(
  lifecycle: AgentLifecycleService,
  configurations: CandidateConfigurationService | null
): AgentPinAuthority {
  return {
    async resolveInstalledRelease({ tenantId, agentId }) {
      const resolved = await lifecycle.resolveInstalledConfig({ tenantId, agentId });
      let configuration: ReleaseConfigurationView | null = null;
      if (configurations && resolved.revision.candidateId !== null) {
        try {
          const row = await configurations.getCandidateConfiguration(
            { tenantId, userId: resolved.installation.installedBy },
            resolved.installation.agentId,
            resolved.revision.candidateId
          );
          configuration = {
            models: row.models.map((model) => ({
              dependencyId: model.dependencyId,
              modelId: model.modelId
            })),
            skills: row.dependencies
              .filter((dep) => dep.kind === 'skill')
              .map((dep) => ({
                dependencyId: dep.id,
                revisionId: dep.revisionId,
                revisionDigest: dep.revisionDigest
              })),
            plugins: row.plugins.map((pin) => ({
              dependencyId: pin.dependencyId,
              pluginKey: pin.pluginKey,
              definitionRevisionDigest: pin.definitionRevisionDigest,
              allowedOperations: [...pin.allowedOperations]
            }))
          };
        } catch (error) {
          // No durable closure yet is an honest null; any other read failure
          // propagates and fails closed in the authority.
          if ((error as { code?: unknown }).code !== 'candidate_configuration_not_found')
            throw error;
        }
      }
      return {
        installation: resolved.installation,
        release: resolved.release,
        revision: resolved.revision,
        candidate: resolved.candidate,
        decision: resolved.decision,
        spec: resolved.canonicalSpec,
        configuration
      };
    }
  };
}

/**
 * Model-gateway adapter: one authorized resolution + the principal's default
 * identifier. Without a credential resolver the adapter REFUSES resolution —
 * a sealed model fact that could never be decrypted must not exist.
 */
export function modelAuthorityOf(
  store: ModelCatalogStore,
  policy: ModelAccessPolicy,
  credentials: ProviderCredentialResolver | null
): ModelAuthority {
  return {
    async resolveAuthorized(principal, identifier) {
      if (!credentials)
        throw new ModelAuthorityError(
          'model_unavailable',
          'provider credential authority unavailable; runs are refused rather than executed without decryption'
        );
      try {
        const resolved = await resolveAuthorizedModel(store, policy, principal, identifier);
        return {
          modelCatalogId: resolved.model.id,
          routeId: resolved.route.id,
          providerId: resolved.provider.id,
          routeProtocol: resolved.route.protocol,
          upstreamModelId: resolved.route.upstreamModelId,
          providerBaseUrl: resolved.provider.baseUrl
        };
      } catch (error) {
        if (error instanceof CatalogError) {
          if (error.code === 'model_not_authorized')
            throw new ModelAuthorityError(
              'model_not_authorized',
              `model ${identifier} is not available to this principal`
            );
          if (error.code === 'modelhub_not_found' || error.code === 'model_route_unavailable')
            throw new ModelAuthorityError(
              'model_unavailable',
              `model ${identifier} has no usable route`
            );
        }
        throw new ModelAuthorityError('authority_failed', 'model authority failed');
      }
    },
    async defaultIdentifier(principal) {
      const preference =
        (await store.getPreference(principal.tenantId, principal.userId, 'tenant')) ??
        (await store.getPreference(principal.tenantId, principal.userId, 'personal'));
      if (preference) return preference.defaultModelId;
      const models = await store.listModels(principal.tenantId, {
        ownerUserId: null,
        status: 'enabled'
      });
      return models[0]?.modelId ?? null;
    }
  };
}

/**
 * E01 round-6 — artifacts adapter for the skills domain's narrow byte-read
 * port: a logical skill reference is authorized by THIS tenant's own live
 * artifact record (status-gated, digest-keyed), and bytes are opened only by
 * that record's tenant-scoped id. The port never sees a raw blob key, so the
 * caller can never turn a content digest into a read without the tenant's
 * resource proof; content-addressed blobs still dedupe physically across
 * tenants — every logical reference carries its own authorization.
 *
 * E01 round-7: the open goes through ArtifactService.openReader, so the read's
 * cancellation signal reaches the BYTE-IO OWNER (a pending pull is destroyed
 * at the source, not merely checked between pulls) and the returned stream's
 * close() is the confirmed release contract the skills read loop relies on.
 */
export function artifactsSkillAccess(service: {
  findLiveByDigest(
    tenantId: string,
    digest: string
  ): Promise<{
    id: string;
    digest: string | null;
    sizeBytes: number;
    status: string;
  } | null>;
  openReader(
    tenantId: string,
    id: string,
    context?: { signal?: AbortSignal }
  ): Promise<{ reader: SkillArtifactByteStream }>;
}): SkillArtifactAccess {
  return {
    async liveArtifactByDigest(tenantId, contentDigest) {
      const record = await service.findLiveByDigest(tenantId, contentDigest);
      return record
        ? {
            artifactId: record.id,
            digest: record.digest,
            sizeBytes: record.sizeBytes,
            status: record.status
          }
        : null;
    },
    async openArtifact(tenantId, artifactId, context) {
      const signal = context?.signal;
      const opened = await service.openReader(tenantId, artifactId, {
        ...(signal ? { signal } : {})
      });
      return opened.reader;
    }
  };
}

/**
 * Skills adapter: revision liveness + digests, and the VERIFIED instruction
 * content (E01 round-5/6). The byte-read rule itself lives in the skills
 * domain (`SkillService.readInstruction` → `readInstructionDocument`):
 * v1 renders and digest-matches the inline template; v2 reads the entry
 * bytes ONLY through this tenant's live artifact record (resource proof),
 * with the declared size and the domain cap enforced in flight and the
 * sha256 content digest verified before any text is returned — 'ready'
 * metadata never substitutes for authorized, readable, matching bytes.
 * Code-carrying failures ('skill_revoked' / 'skill_bytes_missing') let the
 * authority refuse with the precise vocabulary.
 */
export function skillAuthorityOf(service: SkillService): SkillAuthority {
  return {
    async getRevision(tenantId, revisionId) {
      const revision = await service.getRevision(tenantId, revisionId);
      return {
        skillId: revision.skillId,
        status: revision.status,
        revoked: revision.revoked,
        sourceDigest: revision.sourceDigest,
        manifestDigest: revision.manifestDigest,
        entryContentDigest: instructionEntryDigest(revision.manifest)
      };
    },
    async getInstruction(tenantId, revisionId, context) {
      // E01 round-7: the dispatch-time cancellation signal rides the adapter
      // into the domain read — run advancement that is canceled mid-assembly
      // ends the byte read at its owner instead of losing the cancel here.
      const signal = context?.signal;
      const document = await service.readInstruction(tenantId, revisionId, {
        ...(signal ? { signal } : {})
      });
      return {
        manifestDigest: document.manifestDigest,
        entryContentDigest: document.entry.contentDigest,
        schemaVersion: document.schemaVersion,
        text: document.text
      };
    }
  };
}

// ---------------------------------------------------------------------------
// Principal derivation (server-side facts; client bodies never supply these)
// ---------------------------------------------------------------------------

export function httpExecutionPrincipal(
  session: { user: Pick<UserRecord, 'tenantId' | 'id'> },
  scope: { workspaceId: string }
): ExecutionPrincipal {
  return {
    tenantId: session.user.tenantId,
    workspaceId: scope.workspaceId,
    subject: { kind: 'user', id: session.user.id },
    source: 'http-session',
    delegatedBy: null
  };
}

export function wsExecutionPrincipal(
  session: { user: Pick<UserRecord, 'tenantId' | 'id'> },
  scope: { workspaceId: string }
): ExecutionPrincipal {
  return {
    tenantId: session.user.tenantId,
    workspaceId: scope.workspaceId,
    subject: { kind: 'user', id: session.user.id },
    source: 'ws-session',
    delegatedBy: null
  };
}

/** ExecutionPrincipal → the lean persisted shape on collaboration outer runs. */
export function outerRunPrincipalOf(
  principal: ExecutionPrincipal | null
): OuterRunPrincipal | null {
  if (!principal) return null;
  return {
    subjectKind: principal.subject.kind,
    subjectId: principal.subject.id,
    source: principal.source
  };
}
