import { migrateAssetDocument } from '@keeco/contracts';
/**
 * Runtime package draft service (P12c batch 6 b-3a), ported from the legacy
 * Go `agent/service/runtime_package_draft.go`.
 *
 * Semantics preserved:
 * - one mutable draft row per agent; upsert is an optimistic CAS (no row →
 *   expectedVersion must be 0; stale versions → 409
 *   agent_runtime_package_draft_version_conflict);
 * - GET re-decodes the stored manifest with the authoring codec and echoes
 *   the STORED digest (a stale digest from an older codec does not block the
 *   editor; the next save rewrites it);
 * - with no draft row, GET falls back to the embedded baseline package
 *   manifest (source='package', version=0);
 * - validation runs the admission decode and reports issues as data
 *   ({valid:false, issues:[…]}) instead of failing the request;
 * - resolveCanonicalManifest is the BuildSandbox authority path: digest
 *   mismatch → 409 agent_runtime_package_draft_digest_mismatch.
 *
 * The package manifest codec is native to this package (no external port), so
 * it is always available; only the baseline catalog can be absent.
 */

import { newEntityId } from '@keeco/ids';
import { baselinePackageManifestYaml } from './baseline-packages.js';
import {
  decodeAuthoringPackageManifest,
  decodePackageManifest,
  PackageManifestIssueError,
  type PackageManifestDocument
} from './package-manifest.js';
import {
  compileRuntimePackage,
  RuntimePackageInputError,
  type RuntimePackageCompilation
} from './runtime-package-compiler.js';
import type { AgentPlatformStore } from './store.js';
import { AgentPlatformError, type RuntimePackageDraftRecord } from './types.js';

export const RUNTIME_PACKAGE_DRAFT_SOURCE_DRAFT = 'draft';
export const RUNTIME_PACKAGE_DRAFT_SOURCE_PACKAGE = 'package';

export interface RuntimePackageDraftActor {
  readonly tenantId: string;
  readonly userId: string;
}

export interface RuntimePackageDraftView {
  readonly agentId: string;
  readonly packageKey: string;
  /** Canonical JSON text of the manifest (parse for the wire object). */
  readonly manifest: string;
  readonly digest: string;
  readonly version: number;
  readonly source: 'draft' | 'package';
}

export interface RuntimePackageDraftIssue {
  readonly code: string;
  readonly path: string;
  readonly message: string;
}

export interface RuntimePackageDraftValidationReport {
  readonly valid: boolean;
  readonly digest: string;
  readonly canonicalJson: string;
  readonly issues: readonly RuntimePackageDraftIssue[];
}

export interface UpdateRuntimePackageDraftCommand {
  readonly agentId: string;
  readonly expectedVersion: number;
  /** Raw manifest body (YAML or JSON text). */
  readonly manifest: string;
}

export interface ValidateRuntimePackageDraftCommand {
  readonly agentId: string;
  readonly manifest: string;
}

/** Legacy SandboxPackageManifestCatalog port (embedded baseline YAML). */
export interface RuntimePackageBaselineCatalog {
  manifestYaml(packageKey: string): string | null;
}

export const embeddedBaselineCatalog: RuntimePackageBaselineCatalog = {
  manifestYaml: baselinePackageManifestYaml
};

export interface RuntimePackageDraftServiceOptions {
  readonly catalog?: RuntimePackageBaselineCatalog;
  readonly now?: () => Date;
  readonly newId?: () => string;
  /** Deployment compiler port; pass null to model the legacy 503 boundary. */
  readonly compiler?: RuntimePackageCompiler | null;
}

/** Legacy RuntimePackageDeploymentCompiler port shape. */
export type RuntimePackageCompiler = (manifest: string) => RuntimePackageCompilation;

export interface CompileRuntimePackageDraftCommand {
  readonly agentId: string;
  /** Raw manifest body; empty or 'null' compiles the current draft view. */
  readonly manifest?: string;
}

export class RuntimePackageDraftService {
  private readonly catalog: RuntimePackageBaselineCatalog | null;
  private readonly now: () => Date;
  private readonly newId: () => string;
  private readonly compiler: RuntimePackageCompiler | null;

  constructor(
    private readonly store: AgentPlatformStore,
    options: RuntimePackageDraftServiceOptions = {}
  ) {
    this.catalog = options.catalog ?? embeddedBaselineCatalog;
    this.now = options.now ?? (() => new Date());
    this.newId = options.newId ?? (() => newEntityId());
    this.compiler = options.compiler === undefined ? compileRuntimePackage : options.compiler;
  }

  async getDraft(
    actor: RuntimePackageDraftActor,
    agentId: string
  ): Promise<RuntimePackageDraftView> {
    const tenantId = requireTenant(actor);
    const id = agentId.trim();
    const draft = await this.store.getRuntimePackageDraft(tenantId, id);
    if (draft) {
      // Authoring GET opens the editor even when the stored digest came from
      // an older codec; admission verifies the digest at resolve time.
      const document = this.decodeAuthoring(draft.manifest, draft.packageKey);
      return {
        agentId: id,
        packageKey: draft.packageKey,
        manifest: document.canonicalJson,
        digest: draft.digest,
        version: draft.version,
        source: RUNTIME_PACKAGE_DRAFT_SOURCE_DRAFT
      };
    }
    const packageKey = await this.runtimePackageKey(tenantId, id);
    return this.baselineDraft(packageKey, id);
  }

  async upsertDraft(
    actor: RuntimePackageDraftActor,
    command: UpdateRuntimePackageDraftCommand
  ): Promise<RuntimePackageDraftView> {
    const tenantId = requireTenant(actor);
    const id = command.agentId.trim();
    const packageKey = await this.runtimePackageKey(tenantId, id);
    const previousShape = this.decodeAuthoring(requireManifest(command.manifest), packageKey);
    const document = this.decodeAuthoring(
      JSON.stringify(migrateAssetDocument(previousShape.manifest)),
      packageKey
    );
    const now = this.now();
    const current = await this.store.getRuntimePackageDraft(tenantId, id);
    if (!current) {
      if (command.expectedVersion !== 0) {
        throw new AgentPlatformError(
          'agent_runtime_package_draft_version_conflict',
          'Agent runtime package draft version conflicts with the current value.'
        );
      }
      const created: RuntimePackageDraftRecord = {
        id: this.newId(),
        tenantId,
        agentId: id,
        packageKey,
        manifest: document.canonicalJson,
        digest: document.digest,
        version: 1,
        createdBy: actor.userId,
        updatedBy: actor.userId,
        createdAt: now,
        updatedAt: now
      };
      await this.store.createRuntimePackageDraft(created);
      return {
        agentId: id,
        packageKey,
        manifest: document.canonicalJson,
        digest: document.digest,
        version: 1,
        source: RUNTIME_PACKAGE_DRAFT_SOURCE_DRAFT
      };
    }
    if (current.version !== command.expectedVersion) {
      throw new AgentPlatformError(
        'agent_runtime_package_draft_version_conflict',
        'Agent runtime package draft version conflicts with the current value.'
      );
    }
    const updated: RuntimePackageDraftRecord = {
      ...current,
      packageKey,
      manifest: document.canonicalJson,
      digest: document.digest,
      version: current.version + 1,
      updatedBy: actor.userId,
      updatedAt: now
    };
    // The store enforces the CAS atomically; a stale read above still loses.
    await this.store.saveRuntimePackageDraft(updated, command.expectedVersion);
    return {
      agentId: id,
      packageKey,
      manifest: document.canonicalJson,
      digest: document.digest,
      version: updated.version,
      source: RUNTIME_PACKAGE_DRAFT_SOURCE_DRAFT
    };
  }

  async validateDraft(
    actor: RuntimePackageDraftActor,
    command: ValidateRuntimePackageDraftCommand
  ): Promise<RuntimePackageDraftValidationReport> {
    const tenantId = requireTenant(actor);
    const id = command.agentId.trim();
    const packageKey = await this.runtimePackageKey(tenantId, id);
    const body = requireManifest(command.manifest);
    try {
      const document = this.decodeAdmission(body, packageKey);
      return {
        valid: true,
        digest: document.digest,
        canonicalJson: document.canonicalJson,
        issues: []
      };
    } catch (error) {
      if (error instanceof PackageManifestIssueError) {
        return {
          valid: false,
          digest: '',
          canonicalJson: '',
          issues: [{ code: error.issueCode, path: error.issuePath, message: error.issueMessage }]
        };
      }
      throw error;
    }
  }

  /**
   * Legacy CompileRuntimePackage: compiles the posted manifest, or the
   * current draft view when the body carries no manifest. Decode issues map
   * to 400 agent_runtime_package_manifest_invalid; the compiler-input gate
   * stays a plain internal error (legacy generic-error → 500 path).
   */
  async compileDraft(
    actor: RuntimePackageDraftActor,
    command: CompileRuntimePackageDraftCommand
  ): Promise<RuntimePackageCompilation> {
    const tenantId = requireTenant(actor);
    if (this.compiler === null) {
      throw new AgentPlatformError(
        'runtime_package_compiler_unavailable',
        'Runtime package compiler is unavailable.'
      );
    }
    const id = command.agentId.trim();
    if (id === '') {
      throw new AgentPlatformError('runtime_package_compile_agent_required', 'Agent is required.');
    }
    const agent = await this.store.getAgent(tenantId, id);
    if (!agent) {
      throw new AgentPlatformError('agent_not_found', 'agent not found');
    }
    let manifest = command.manifest ?? '';
    if (manifest === '' || manifest === 'null') {
      const view = await this.getDraft(actor, id);
      manifest = view.manifest;
    }
    try {
      return this.compiler(manifest);
    } catch (error) {
      if (error instanceof PackageManifestIssueError) {
        throw new AgentPlatformError('agent_runtime_package_manifest_invalid', error.issueMessage);
      }
      if (error instanceof RuntimePackageInputError) throw error;
      throw new AgentPlatformError(
        'runtime_package_compile_invalid',
        'Runtime package could not be compiled.'
      );
    }
  }

  /**
   * Legacy ManifestDraftResolver: admission-decode the persisted draft and
   * prove the requested digest matches before handing out canonical JSON.
   */
  async resolveCanonicalManifest(
    tenantId: string,
    agentId: string,
    digest: string
  ): Promise<string> {
    const draft = await this.store.getRuntimePackageDraftByDigest(
      tenantId.trim(),
      agentId.trim(),
      digest.trim()
    );
    if (!draft) {
      throw new AgentPlatformError(
        'agent_runtime_package_draft_digest_mismatch',
        'Runtime package draft digest does not match the requested digest.'
      );
    }
    const document = this.decodeAdmission(draft.manifest, draft.packageKey);
    if (document.digest !== digest.trim()) {
      throw new AgentPlatformError(
        'agent_runtime_package_draft_digest_mismatch',
        'Runtime package draft digest does not match the requested digest.'
      );
    }
    return document.canonicalJson;
  }

  /**
   * Legacy startConstruction runtime-package binding: the CURRENT draft view
   * must be a persisted draft whose stored digest equals the digest the OCI
   * source pinned (409 oci_runtime_package_draft_mismatch otherwise), then the
   * manifest passes the admission decode (400 manifest_invalid on issues).
   * Returns the decoded document so the caller can run the injection contract
   * checks against it.
   */
  async resolveDraftDocument(
    actor: RuntimePackageDraftActor,
    agentId: string,
    expectedDigest: string
  ): Promise<PackageManifestDocument> {
    const view = await this.getDraft(actor, agentId);
    if (
      view.source !== RUNTIME_PACKAGE_DRAFT_SOURCE_DRAFT ||
      view.digest !== expectedDigest.trim()
    ) {
      throw new AgentPlatformError(
        'oci_runtime_package_draft_mismatch',
        'OCI runtime package draft has changed and must be saved again.'
      );
    }
    try {
      return this.decodeAdmission(view.manifest, view.packageKey);
    } catch (error) {
      if (error instanceof PackageManifestIssueError) {
        throw new AgentPlatformError('agent_runtime_package_manifest_invalid', error.issueMessage);
      }
      throw error;
    }
  }

  /** packageKey comes from the agent authoring draft's metadata.key. */
  private async runtimePackageKey(tenantId: string, agentId: string): Promise<string> {
    const draft = await this.store.getDraft(tenantId, agentId);
    if (!draft) {
      throw new AgentPlatformError('agent_draft_not_found', 'agent draft not found');
    }
    const packageKey = draft.spec.metadata.key.trim();
    if (packageKey === '') {
      throw new AgentPlatformError(
        'agent_runtime_package_key_missing',
        'Agent draft is missing metadata.key.'
      );
    }
    return packageKey;
  }

  private async baselineDraft(
    packageKey: string,
    agentId: string
  ): Promise<RuntimePackageDraftView> {
    if (!this.catalog) {
      throw new AgentPlatformError(
        'construction_unavailable',
        'Runtime package baseline catalog is unavailable.'
      );
    }
    const body = this.catalog.manifestYaml(packageKey);
    if (body === null) {
      // Legacy: catalog miss is wrapped as agent_authoring_draft_invalid.
      throw new AgentPlatformError(
        'agent_authoring_draft_invalid',
        `Authoring draft could not be loaded: unknown sandbox package "${packageKey}".`
      );
    }
    const document = this.decodeAuthoring(body, packageKey);
    return {
      agentId,
      packageKey,
      manifest: document.canonicalJson,
      digest: document.digest,
      version: 0,
      source: RUNTIME_PACKAGE_DRAFT_SOURCE_PACKAGE
    };
  }

  private decodeAuthoring(body: string, expectedPackageKey: string): PackageManifestDocument {
    return this.decode(body, expectedPackageKey, true);
  }

  private decodeAdmission(body: string, expectedPackageKey: string): PackageManifestDocument {
    return this.decode(body, expectedPackageKey, false);
  }

  private decode(
    body: string,
    expectedPackageKey: string,
    authoring: boolean
  ): PackageManifestDocument {
    const document = authoring ? decodeAuthoringPackageManifest(body) : decodePackageManifest(body);
    if (document.packageKey.trim() !== expectedPackageKey.trim()) {
      throw new PackageManifestIssueError(
        'PackageValueInvalid',
        '/metadata/key',
        "manifest metadata.key must match the agent's installed package key"
      );
    }
    return document;
  }
}

function requireTenant(actor: RuntimePackageDraftActor): string {
  const tenantId = actor.tenantId.trim();
  if (tenantId === '') {
    throw new AgentPlatformError('agent_invalid', 'tenant id is required');
  }
  return tenantId;
}

function requireManifest(body: string): string {
  if (body.length === 0) {
    throw new AgentPlatformError(
      'agent_runtime_package_manifest_required',
      'Runtime package manifest is required.'
    );
  }
  return body;
}
