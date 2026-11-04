import { newEntityId } from '@keeco/ids';
import type { AppStoreOwner } from '@keeco/contracts';
import { AppStoreError, type AppStoreCatalog } from './catalog.js';
import {
  appStoreDigest,
  publicationBinding,
  sameOwner,
  validatePublicationEvidence,
  type AppStorePublicationBinding,
  type AppStorePublicationEvidence
} from './admission.js';
import {
  assertSourcePublicationHead,
  descriptionDigest,
  type AppStoreSourceInput
} from './sources.js';
import { digest, ENGINE_PINS, EXTERNAL_SCAN_POLICY, RULES_DIGEST } from './external-scan-policy.js';
import { externalInventoryDigest, validateInventory } from './external-scan-inventory.js';
import {
  EXTERNAL_SCAN_MAX_AGE_MS,
  EXTERNAL_SOURCE_IDENTITY,
  type ExternalComponentState,
  type ExternalComponentIntent,
  type ExternalPublicationJob
} from './external-publication-types.js';
import type { ExternalPublicationStore } from './external-publication-store.js';
import type { ExternalPublicationArtifacts } from './external-publication-artifacts.js';

export function externalIntakeProof(definition: ExternalPublicationJob['definition']): string {
  const { sourceEvidenceDigest: _, ...proof } = definition;
  return digest(JSON.stringify(proof));
}
export class ExternalPublicationSource {
  private disposed = false;
  dispose(): void {
    this.disposed = true;
  }
  private live(): void {
    if (this.disposed) throw new AppStoreError('app_store_unavailable');
  }
  constructor(
    private readonly catalog: AppStoreCatalog,
    private readonly store: ExternalPublicationStore,
    private readonly artifacts: ExternalPublicationArtifacts,
    private readonly now: () => Date = () => new Date()
  ) {}
  definition(job: ExternalPublicationJob, component: ExternalComponentIntent): AppStoreSourceInput {
    const d = job.definition;
    const artifact = JSON.stringify({
      schemaVersion: 1,
      source: 'external-upload-v1',
      intakeId: d.id,
      sourceId: d.sourceId,
      sourceEvidenceDigest: d.sourceEvidenceDigest,
      inventoryDigest: d.inventoryDigest,
      entryPath: component.entryPath,
      entryDigest: d.files.find((f) => f.path === component.entryPath)?.digest,
      signature: 'absent'
    });
    return {
      schemaVersion: 3,
      sourceClass: 'external',
      publicationHead: component.publicationHead,
      sourceIdentity: EXTERNAL_SOURCE_IDENTITY,
      sourceKey: component.sourceKey,
      revision: d.id,
      predecessor: component.predecessor,
      item: component.item,
      version: {
        label: component.label,
        artifactDigest: descriptionDigest(artifact),
        manifest: { schemaVersion: 1, hosts: ['desktop', 'web'], capabilities: [], permissions: [] }
      },
      artifact
    };
  }
  async reserve(job: ExternalPublicationJob, component: ExternalComponentIntent) {
    this.live();
    return this.store.guard(job, () =>
      this.catalog.reserveSource(job.definition.owner, this.definition(job, component))
    );
  }
  async bindings(job: ExternalPublicationJob) {
    this.live();
    const result = [];
    for (const component of job.definition.components) {
      const mapped = await this.store.mapping(
        job.definition.owner,
        component.sourceKey,
        job.definition.id
      );
      if (!mapped?.versionId) continue;
      result.push({
        entryPath: component.entryPath,
        binding: await publicationBinding(
          this.catalog,
          job.definition.owner,
          mapped.itemId,
          mapped.versionId
        )
      });
    }
    return result;
  }
  /** Historical publication facts survive a lost projection, cancellation and withdrawal.
   * This only reads the existing immutable source/admission authority: it neither
   * proves current acquisition eligibility nor republishes a head. */
  async components(job: ExternalPublicationJob): Promise<ExternalComponentState[]> {
    this.live();
    const result = structuredClone(job.state.components);
    for (const component of job.definition.components) {
      const mapped = await this.store.mapping(
        job.definition.owner,
        component.sourceKey,
        job.definition.id
      );
      if (!mapped?.versionId) continue;
      const source = await this.catalog.getSource(
        job.definition.owner,
        mapped.itemId,
        mapped.versionId
      );
      if (!source) continue;
      const { itemId: _, versionId: __, ...content } = source;
      if (JSON.stringify(content) !== JSON.stringify(this.definition(job, component))) continue;
      const version = await this.catalog.getVersion(
        job.definition.owner,
        mapped.itemId,
        mapped.versionId
      );
      // External-v3 currently admits only dependency-free data descriptions.
      // Fail explicitly if that format expands; never silently omit graph nodes.
      if (
        !version ||
        version.manifest.schemaVersion !== 1 ||
        (version.manifest.dependencies?.length ?? 0) !== 0 ||
        version.artifactDigest !== source.version.artifactDigest ||
        JSON.stringify(version.manifest) !== JSON.stringify(source.version.manifest)
      )
        throw new AppStoreError('app_store_source_drift');
      const graph: AppStorePublicationBinding['graph'] = [
        {
          itemId: mapped.itemId,
          versionId: mapped.versionId,
          artifactDigest: version.artifactDigest,
          manifestDigest: appStoreDigest(version.manifest)
        }
      ];
      // Only immutable version facts enter this historical binding. Current
      // revocation, head and scan freshness remain live eligibility concerns.
      const historicalBinding: AppStorePublicationBinding = {
        owner: job.definition.owner,
        ...graph[0]!,
        closureDigest: appStoreDigest(graph),
        graph
      };
      // This exact intent can only commit at its observed head's next revision.
      const headRevision = component.publicationHead.revision + 1;
      const admission = await this.catalog.getAdmission(
        job.definition.owner,
        mapped.itemId,
        headRevision
      );
      if (
        admission?.evidence.source !== 'external' ||
        admission.evidence.sourceIdentity !== EXTERNAL_SOURCE_IDENTITY ||
        admission.evidence.binding.graph.length !== 1 ||
        JSON.stringify(admission.evidence.binding) !== JSON.stringify(historicalBinding)
      )
        continue;
      const state = result.find((c) => c.entryPath === component.entryPath)!;
      state.itemId = mapped.itemId;
      state.versionId = mapped.versionId;
      state.status = 'published';
      state.failure = null;
      state.receipt = { admissionId: admission.id, headRevision };
    }
    return result;
  }
  async verify(binding: AppStorePublicationBinding): Promise<AppStorePublicationEvidence | null> {
    return (await this.verifiedPackage(structuredClone(binding)))?.evidence ?? null;
  }
  /** Trusted host input, not a public byte-download API. Keep the full scanned
   * closure: consumers must not silently drop referenced files or invent native provenance. */
  async readPublishedPackage(
    owner: AppStoreOwner,
    itemId: string,
    versionId: string,
    signal?: AbortSignal
  ) {
    signal?.throwIfAborted();
    this.live();
    owner = structuredClone(owner);
    const sourceOwner = await this.catalog.getSourceOwner(itemId);
    if (!sourceOwner || !sameOwner(sourceOwner, owner))
      throw new AppStoreError('app_store_forbidden');
    if (!(await this.catalog.isVersionPublished(owner, itemId, versionId)))
      throw new AppStoreError('app_store_unpublished');
    const binding = await publicationBinding(this.catalog, owner, itemId, versionId);
    const verified = await this.verifiedPackage(binding, signal);
    if (!verified) throw new AppStoreError('app_store_admission_denied');
    validatePublicationEvidence(verified.evidence, binding, this.now(), false);
    return {
      intakeId: verified.job.definition.id,
      scope: { ...verified.job.definition.scope },
      entryPath: verified.component.entryPath,
      inventoryDigest: verified.job.definition.inventoryDigest,
      sourceEvidenceDigest: verified.job.definition.sourceEvidenceDigest,
      artifactDigest: binding.artifactDigest,
      files: verified.files
    };
  }
  /** Local retained bytes, validated against the immutable acceptance receipt.
   * The caller must enforce installation/owner admission. Publication workers and
   * scan freshness are acquisition concerns; explicit revocations remain live. */
  async readInstalledPackage(
    owner: AppStoreOwner,
    itemId: string,
    versionId: string,
    signal?: AbortSignal
  ) {
    signal?.throwIfAborted();
    const mapped = await this.catalog.getSource(owner, itemId, versionId);
    const version = await this.catalog.getVersion(owner, itemId, versionId);
    if (
      !mapped ||
      mapped.sourceIdentity !== EXTERNAL_SOURCE_IDENTITY ||
      !mapped.publicationHead ||
      !version ||
      version.revokedAt ||
      descriptionDigest(mapped.artifact) !== version.artifactDigest
    )
      throw new AppStoreError('app_store_admission_denied');
    const accepted = await this.catalog.getAdmission(
      owner,
      itemId,
      mapped.publicationHead.revision + 1
    );
    const graph = [
      {
        itemId,
        versionId,
        artifactDigest: version.artifactDigest,
        manifestDigest: appStoreDigest(version.manifest)
      }
    ];
    const binding = { owner, ...graph[0]!, closureDigest: appStoreDigest(graph), graph };
    if (
      !accepted ||
      accepted.evidence.source !== 'external' ||
      accepted.evidence.sourceIdentity !== EXTERNAL_SOURCE_IDENTITY ||
      accepted.evidence.revoked ||
      accepted.evidence.containsThirdPartyExecutable ||
      JSON.stringify(accepted.evidence.binding) !== JSON.stringify(binding)
    )
      throw new AppStoreError('app_store_admission_denied');
    const job = await this.store.get(mapped.revision);
    const component = job?.definition.components.find((c) => c.sourceKey === mapped.sourceKey);
    if (
      !job ||
      job.revokedAt ||
      !component ||
      !sameOwner(job.definition.owner, owner) ||
      externalIntakeProof(job.definition) !== job.definition.sourceEvidenceDigest
    )
      throw new AppStoreError('app_store_admission_denied');
    const { itemId: _item, versionId: _version, ...content } = mapped;
    if (JSON.stringify(content) !== JSON.stringify(this.definition(job, component)))
      throw new AppStoreError('app_store_source_drift');
    const attemptId = accepted.evidence.scan?.reference.replace(/^external-scan\//, '');
    const receipt = attemptId
      ? await this.store.scan({ ...job, state: { ...job.state, attemptId } })
      : null;
    const report = receipt?.result;
    if (
      !report ||
      report.status !== 'passed' ||
      accepted.evidence.scan?.outcome !== 'passed' ||
      accepted.evidence.scan.closureDigest !== binding.closureDigest ||
      report.checks.source.status !== 'external-required' ||
      report.checks.inventory.status !== 'complete' ||
      report.checks.secrets.status !== 'complete' ||
      report.checks.instructions.status !== 'complete' ||
      report.checks.dependencies.status !== 'not-applicable' ||
      report.findings.length ||
      receipt?.sourceVerification !== 'received-from-authenticated-uploader' ||
      report.policy !== accepted.evidence.policyVersion ||
      report.rulesDigest !== accepted.evidence.scan?.rulesVersion ||
      report.completedAt !== accepted.evidence.scan?.completedAt ||
      report.inventoryDigest !== job.definition.inventoryDigest ||
      report.sourceEvidenceDigest !== job.definition.sourceEvidenceDigest ||
      JSON.stringify(receipt.bindings.find((b) => b.entryPath === component.entryPath)?.binding) !==
        JSON.stringify(binding)
    )
      throw new AppStoreError('app_store_admission_denied');
    const files = await this.artifacts.read(job, signal);
    try {
      validateInventory(files);
      if (
        externalInventoryDigest(files) !== job.definition.inventoryDigest ||
        report.contentDigest !==
          digest(
            Buffer.concat(
              [...files]
                .sort((a, b) => a.path.localeCompare(b.path))
                .map((f) => Buffer.from(f.content))
            )
          )
      )
        throw new AppStoreError('app_store_source_drift');
      const current = await this.store.get(job.definition.id);
      const currentVersion = await this.catalog.getVersion(owner, itemId, versionId);
      if (
        !current ||
        current.revokedAt ||
        !currentVersion ||
        currentVersion.revokedAt ||
        current.definition.sourceEvidenceDigest !== job.definition.sourceEvidenceDigest
      )
        throw new AppStoreError('app_store_version_revoked');
      signal?.throwIfAborted();
      return {
        intakeId: job.definition.id,
        scope: { ...job.definition.scope },
        entryPath: component.entryPath,
        inventoryDigest: job.definition.inventoryDigest,
        sourceEvidenceDigest: job.definition.sourceEvidenceDigest,
        artifactDigest: version.artifactDigest,
        files
      };
    } catch (error) {
      for (const file of files) file.content.fill(0);
      throw error;
    }
  }
  private async verifiedPackage(binding: AppStorePublicationBinding, signal?: AbortSignal) {
    signal?.throwIfAborted();
    this.live();
    const version = await this.catalog.getVersion(binding.owner, binding.itemId, binding.versionId);
    if (!version || version.revokedAt) return null;
    const mapped = await this.catalog.getSource(binding.owner, binding.itemId, binding.versionId);
    if (
      mapped?.sourceClass !== 'external' ||
      mapped.schemaVersion !== 3 ||
      mapped.sourceIdentity !== EXTERNAL_SOURCE_IDENTITY
    )
      return null;
    const job = await this.store.get(mapped.revision);
    if (
      !job ||
      !sameOwner(job.definition.owner, binding.owner) ||
      job.revokedAt ||
      ['awaiting-upload', 'awaiting-authorization', 'queued', 'scanning', 'cancelled'].includes(
        job.state.status
      ) ||
      externalIntakeProof(job.definition) !== job.definition.sourceEvidenceDigest
    )
      return null;
    const component = job.definition.components.find((c) => c.sourceKey === mapped.sourceKey);
    if (!component) return null;
    const { itemId: _, versionId: __, ...content } = mapped;
    if (JSON.stringify(content) !== JSON.stringify(this.definition(job, component))) return null;
    const receipt = await this.store.scan(job);
    const report = receipt?.result;
    const now = this.now();
    const completed = Date.parse(report?.completedAt ?? '');
    if (
      !report ||
      report.status !== 'passed' ||
      !Number.isFinite(completed) ||
      completed > now.getTime() ||
      now.getTime() >= completed + EXTERNAL_SCAN_MAX_AGE_MS ||
      report.policy !== EXTERNAL_SCAN_POLICY ||
      report.rulesDigest !== RULES_DIGEST ||
      report.inventoryDigest !== job.definition.inventoryDigest ||
      report.sourceEvidenceDigest !== job.definition.sourceEvidenceDigest ||
      receipt?.sourceVerification !== 'received-from-authenticated-uploader' ||
      report.checks.source.status !== 'external-required' ||
      report.checks.inventory.status !== 'complete' ||
      report.checks.secrets.status !== 'complete' ||
      report.checks.instructions.status !== 'complete' ||
      report.checks.dependencies.status !== 'not-applicable' ||
      report.findings.length
    )
      return null;
    const expectedEngines = [
      { name: 'gitleaks', version: '8.30.1', digest: ENGINE_PINS.gitleaks },
      {
        name: 'semgrep-core',
        version: '1.183.0',
        digest: digest(
          JSON.stringify(Object.entries(ENGINE_PINS).filter(([name]) => name !== 'gitleaks'))
        )
      }
    ];
    if (
      JSON.stringify(report.engines) !== JSON.stringify(expectedEngines) ||
      JSON.stringify(receipt.bindings.find((b) => b.entryPath === component.entryPath)?.binding) !==
        JSON.stringify(binding)
    )
      return null;
    const files = await this.artifacts.read(job, signal);
    validateInventory(files);
    if (
      externalInventoryDigest(files) !== job.definition.inventoryDigest ||
      report.contentDigest !==
        digest(
          Buffer.concat(
            [...files]
              .sort((a, b) => a.path.localeCompare(b.path))
              .map((f) => Buffer.from(f.content))
          )
        )
    )
      return null;
    const paths = files.map((f) => f.path).sort();
    for (const check of ['inventory', 'secrets', 'instructions', 'dependencies'] as const)
      if (JSON.stringify([...report.checks[check].files].sort()) !== JSON.stringify(paths))
        return null;
    // Byte IO may yield while the intake is revoked, cancelled or rescanned.
    // An earlier clean report cannot authorize a later generation's consumption.
    const currentVersion = await this.catalog.getVersion(
      binding.owner,
      binding.itemId,
      binding.versionId
    );
    const currentJob = await this.store.get(job.definition.id);
    const finished = this.now();
    if (signal?.aborted) {
      for (const file of files) file.content.fill(0);
      signal.throwIfAborted();
    }
    this.live();
    if (
      !currentVersion ||
      currentVersion.revokedAt ||
      !currentJob ||
      currentJob.revokedAt ||
      currentJob.state.generation !== job.state.generation ||
      currentJob.state.attemptId !== job.state.attemptId ||
      currentJob.state.status !== job.state.status ||
      currentJob.definition.sourceEvidenceDigest !== job.definition.sourceEvidenceDigest ||
      completed > finished.getTime() ||
      finished.getTime() >= completed + EXTERNAL_SCAN_MAX_AGE_MS
    )
      return null;
    const evidence: AppStorePublicationEvidence = {
      reference: `external-intake/${job.definition.id}/${receipt.attemptId}`,
      subject: binding.owner,
      sourceIdentity: EXTERNAL_SOURCE_IDENTITY,
      source: 'external',
      binding,
      policyVersion: EXTERNAL_SCAN_POLICY,
      issuedAt: finished.toISOString(),
      expiresAt: new Date(
        Math.min(finished.getTime() + 60_000, completed + EXTERNAL_SCAN_MAX_AGE_MS)
      ).toISOString(),
      revoked: false,
      containsThirdPartyExecutable: false,
      scan: {
        outcome: 'passed',
        reference: `external-scan/${receipt.attemptId}`,
        rulesVersion: RULES_DIGEST,
        completedAt: report.completedAt,
        closureDigest: binding.closureDigest
      }
    };
    return { evidence, files, job, component };
  }
  async revalidate(
    _owner: AppStoreOwner,
    graph: readonly { itemId: string; versionId: string }[]
  ): Promise<void> {
    this.live();
    for (const node of graph) {
      const owner = await this.catalog.getSourceOwner(node.itemId);
      if (!owner) continue;
      const mapped = await this.catalog.getSource(owner, node.itemId, node.versionId);
      if (mapped?.sourceClass !== 'external') continue;
      try {
        if (
          !(await this.verify(
            await publicationBinding(this.catalog, owner, node.itemId, node.versionId)
          ))
        )
          throw new AppStoreError('app_store_admission_denied');
      } catch {
        throw new AppStoreError('app_store_admission_denied');
      }
    }
  }
  async publish(
    job: ExternalPublicationJob,
    component: ExternalComponentIntent,
    authorize: () => Promise<boolean>
  ) {
    this.live();
    const { item, version } = await this.reserve(job, component);
    // An admission is immutable. Replaying it never restores a withdrawn/replaced head.
    for (let revision = 1; revision <= item.head.revision; revision++) {
      const receipt = await this.catalog.getAdmission(job.definition.owner, item.id, revision);
      if (
        receipt?.evidence.source === 'external' &&
        receipt.evidence.binding.versionId === version.id
      )
        return {
          itemId: item.id,
          versionId: version.id,
          admissionId: receipt.id,
          headRevision: revision
        };
    }
    assertSourcePublicationHead(this.definition(job, component), item.head);
    const binding = await publicationBinding(
      this.catalog,
      job.definition.owner,
      item.id,
      version.id
    );
    const evidence = await this.verify(binding);
    validatePublicationEvidence(evidence, binding, this.now(), false);
    if (!(await authorize())) throw new AppStoreError('app_store_forbidden');
    const decision = { id: newEntityId(), acceptedAt: this.now().toISOString(), evidence };
    const accepted = await this.store.guard(job, () =>
      this.catalog.publishAdmitted(
        job.definition.owner,
        item.id,
        version.id,
        component.publicationHead.revision,
        decision,
        true
      )
    );
    return {
      itemId: item.id,
      versionId: version.id,
      admissionId: decision.id,
      headRevision: accepted.head.revision
    };
  }
}
