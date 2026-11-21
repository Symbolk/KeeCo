import type { ExternalSkillPublicationSource } from './external-publication.js';
import { ResourcePreparationPoller } from '../../composition/resource-preparation-poller.js';
import { newEntityId } from '@keeco/ids';
import {
  AppStoreError,
  sameOwner,
  type AppStoreCatalog,
  type AppStoreInstallations
} from '@keeco/plugin-platform/resources';
import type {
  AppStoreOwner,
  AppStoreInstallation,
  AppStoreInstallationRevision,
  AppStorePlan,
  AppStorePlanInput,
  AppStorePreparationTarget,
  AppStorePreparationScope,
  AppStoreRealizationEvidence
} from '@keeco/contracts';
import type { BoundSkill, ExecutionPrincipal } from '@keeco/agent-runtime';
import { NATIVE_SKILL_PRODUCER, type SkillService } from '@keeco/skills';
import type { SkillPublicationSource } from './publication.js';

export interface NativeSkillHost {
  readonly externalSource?: ExternalSkillPublicationSource;
  readonly owner: AppStoreOwner;
  readonly target: AppStorePreparationTarget;
  readonly tenantId: string;
  /** Trusted root checks current local-owner identity and proof, including delegated access. */
  authorize(principal: ExecutionPrincipal): Promise<boolean>;
  /** Current root lifetime and actual consumer identity, never a catalog-only ready flag. */
  probe(): Promise<{ service: SkillService; incarnation: string }>;
}

/** Explicit installs only. Preparation and consumption share the existing installation ledger. */
export class SkillInstallationHost {
  private closed = false;
  private flight: Promise<void> | undefined;
  private readonly poller = new ResourcePreparationPoller(() => this.tick());
  private readonly releaseIncarnation = newEntityId();
  constructor(
    private readonly catalog: AppStoreCatalog,
    private readonly installations: AppStoreInstallations,
    private readonly source: SkillPublicationSource,
    readonly host: NativeSkillHost
  ) {}

  private async probe() {
    if (
      this.closed ||
      this.host.owner.kind !== 'local-owner' ||
      this.host.target.kind !== 'local-device' ||
      this.host.target.host !== 'desktop'
    )
      throw new AppStoreError('app_store_host_unavailable');
    const live = await this.host.probe();
    if (this.closed) throw new AppStoreError('app_store_host_unavailable');
    return live;
  }
  private async scope(
    installationId: string,
    observed?: AppStoreInstallation
  ): Promise<AppStorePreparationScope | null> {
    const supported: AppStorePreparationScope['supported'] = [];
    const installation =
      observed ?? (await this.installations.get(this.host.owner, installationId));
    if (!installation) return null;
    const operation = await this.installations.getOperation(
      this.host.owner,
      installation.operationId
    );
    const candidates = [...(operation?.preparationBindings ?? [])];
    if (installation.effectiveRevisionId) {
      const revision = await this.installations.getRevision(
        this.host.owner,
        installation.effectiveRevisionId
      );
      const plan = revision && (await this.installations.getPlan(this.host.owner, revision.planId));
      if (plan) candidates.push(...plan.graph);
    }
    for (const candidate of candidates) {
      const sourceOwner = await this.catalog.getSourceOwner(candidate.itemId);
      const mapped =
        sourceOwner &&
        (await this.catalog.getSource(sourceOwner, candidate.itemId, candidate.versionId));
      if (
        (mapped?.sourceIdentity === NATIVE_SKILL_PRODUCER ||
          (mapped?.sourceIdentity === 'external-upload-v1' && !!this.host.externalSource)) &&
        !supported.some((s) => s.itemId === candidate.itemId && s.versionId === candidate.versionId)
      )
        supported.push({ itemId: candidate.itemId, versionId: candidate.versionId });
    }
    return supported.length
      ? { owner: this.host.owner, target: this.host.target, supported }
      : null;
  }
  async requireSupported(
    owner: AppStoreOwner,
    input: Pick<AppStorePlanInput, 'itemId' | 'versionId' | 'host'>,
    target: AppStorePreparationTarget
  ) {
    if (
      !sameOwner(owner, this.host.owner) ||
      input.host !== 'desktop' ||
      target.host !== this.host.target.host ||
      target.kind !== this.host.target.kind ||
      target.hostId !== this.host.target.hostId
    )
      throw new AppStoreError('app_store_host_unavailable');
    const live = await this.probe();
    const resolver = await this.resolver(input.itemId, input.versionId);
    if (resolver === this.host.externalSource) {
      if (!this.installations.withPreparationCommitGuard)
        throw new AppStoreError('app_store_host_unavailable');
      await this.host.externalSource.inspectPublished(
        owner,
        input.itemId,
        input.versionId,
        live.service
      );
    } else {
      const facts = await resolver.resolvePublished(
        owner,
        input.itemId,
        input.versionId,
        live.service
      );
      if (facts.tenantId !== this.host.tenantId) throw new AppStoreError('app_store_forbidden');
    }
    return { live };
  }
  private async resolver(itemId: string, versionId: string) {
    const sourceOwner = await this.catalog.getSourceOwner(itemId);
    const mapped = sourceOwner && (await this.catalog.getSource(sourceOwner, itemId, versionId));
    if (mapped?.sourceIdentity === NATIVE_SKILL_PRODUCER) return this.source;
    if (mapped?.sourceIdentity === 'external-upload-v1' && this.host.externalSource)
      return this.host.externalSource;
    throw new AppStoreError('app_store_host_unavailable');
  }
  private async installedFacts(
    owner: AppStoreOwner,
    revision: AppStoreInstallationRevision,
    plan: AppStorePlan,
    service: SkillService,
    node: AppStorePlan['graph'][number] = plan.graph[0]!
  ) {
    const implementation = revision.evidence.preparation?.implementations.find(
      (i) =>
        ['keeco-native-inline-skill-v1', 'keeco-scanned-skill-v1'].includes(i.abi) &&
        (i.parts
          ? i.parts.some(
              (part) =>
                part.itemId === node.itemId &&
                part.versionId === node.versionId &&
                part.componentKey === (node.manifest.schemaVersion === 2 ? 'primary' : null)
            )
          : plan.graph.length === 1 && node.manifest.schemaVersion === 1)
    );
    if (!implementation) throw new AppStoreError('app_store_host_unavailable');
    const resolver =
      implementation.abi === 'keeco-scanned-skill-v1' ? this.host.externalSource : this.source;
    if (!resolver) throw new AppStoreError('app_store_host_unavailable');
    const facts = await resolver.resolveInstalled(owner, node.itemId, node.versionId, service);
    if (facts.tenantId !== this.host.tenantId) throw new AppStoreError('app_store_forbidden');
    return { facts, abi: implementation.abi, node };
  }
  private async admitted(owner: AppStoreOwner, id: string, revisionId?: string) {
    if (!sameOwner(owner, this.host.owner)) throw new AppStoreError('app_store_forbidden');
    const live = await this.probe();
    const installation = await this.installations.get(owner, id);
    const effective =
      installation?.effectiveRevisionId &&
      (await this.installations.getRevision(owner, installation.effectiveRevisionId));
    const selected = revisionId
      ? await this.installations.getRevision(owner, revisionId)
      : effective;
    const implementation =
      selected &&
      selected.evidence.preparation?.implementations.find((i) =>
        ['keeco-native-inline-skill-v1', 'keeco-scanned-skill-v1'].includes(i.abi)
      );
    // Host readiness belongs to the local consumer; candidate publication and
    // preparation state never gate an already installed immutable revision.
    if (
      !installation ||
      !selected ||
      !implementation ||
      !effective ||
      !effective.evidence.preparation?.implementations.every(
        (i) => i.incarnation === live.incarnation
      )
    )
      throw new AppStoreError('app_store_host_unavailable');
    const plan = await this.installations.getPlan(owner, selected.planId);
    if (!plan) throw new AppStoreError('app_store_not_found');
    const scope = {
      owner,
      target: this.host.target,
      supported: plan.graph.map(({ itemId, versionId }) => ({ itemId, versionId }))
    };
    const revision = await this.installations.getAdmittedRevision(owner, id, scope, revisionId);
    if (revision?.id !== selected.id) throw new AppStoreError('app_store_host_unavailable');
    const components = [];
    for (const node of plan.graph)
      components.push(await this.installedFacts(owner, revision, plan, live.service, node));
    if (new Set(components.map((component) => component.facts.skillId)).size !== components.length)
      throw new AppStoreError('app_store_admission_denied');
    const current = await this.installations.getAdmittedRevision(owner, id, scope, revisionId);
    if (current?.id !== revision.id || (await this.probe()).incarnation !== live.incarnation)
      throw new AppStoreError('app_store_host_unavailable');
    return { installation, revision, plan, scope, components, live };
  }
  private async authorize(principal: ExecutionPrincipal) {
    if (
      principal.tenantId !== this.host.tenantId ||
      principal.localOwnerAuthentication?.ownerId !== this.host.owner.id ||
      principal.localOwnerAuthentication.deviceId !== this.host.target.hostId ||
      !(await this.host.authorize(principal))
    )
      throw new AppStoreError('app_store_forbidden');
  }
  async resolveInstallation(
    principal: ExecutionPrincipal,
    id: string,
    skillId?: string,
    installationRevisionId?: string
  ): Promise<BoundSkill> {
    await this.authorize(principal);
    const installation = await this.installations.get(this.host.owner, id);
    const { revision, components } = await this.admitted(
      this.host.owner,
      id,
      installation?.versionPolicy === 'fixed' ? installationRevisionId : undefined
    );
    const selected = skillId
      ? components.find((component) => component.facts.skillId === skillId)
      : components.length === 1
        ? components[0]
        : undefined;
    if (!selected) throw new AppStoreError('app_store_admission_denied');
    const { facts, node } = selected;
    return {
      skillId: facts.skillId,
      revisionId: facts.revisionId,
      revisionSourceDigest: facts.revisionSourceDigest,
      manifestDigest: facts.manifestDigest,
      entryContentDigest: facts.entryContentDigest,
      storeInstallation: {
        installationId: id,
        installationRevisionId: revision.id,
        itemId: node.itemId,
        versionId: node.versionId,
        artifactDigest: facts.artifactDigest,
        publicationDigest: facts.publicationDigest
      }
    };
  }
  async resolveSelection(owner: AppStoreOwner, id: string) {
    const selections = await this.resolveSelections(owner, id);
    if (selections.length !== 1) throw new AppStoreError('app_store_admission_denied');
    return selections[0]!;
  }
  async resolveSelections(owner: AppStoreOwner, id: string) {
    const { components, installation, revision } = await this.admitted(owner, id);
    return components.map(({ facts }) => ({
      skillId: facts.skillId,
      revisionId: facts.revisionId,
      storeInstallationId: id,
      ...(installation.versionPolicy === 'fixed'
        ? { storeInstallationRevisionId: revision.id }
        : {})
    }));
  }
  async assertInstallation(principal: ExecutionPrincipal, pin: BoundSkill) {
    await this.authorize(principal);
    const origin = pin.storeInstallation;
    if (!origin) throw new AppStoreError('app_store_admission_denied');
    const { components } = await this.admitted(
      this.host.owner,
      origin.installationId,
      origin.installationRevisionId
    );
    const selected = components.find(
      ({ node }) => node.itemId === origin.itemId && node.versionId === origin.versionId
    );
    if (!selected) throw new AppStoreError('app_store_admission_denied');
    const { facts } = selected;
    if (
      facts.tenantId !== principal.tenantId ||
      facts.skillId !== pin.skillId ||
      facts.revisionId !== pin.revisionId ||
      facts.revisionSourceDigest !== pin.revisionSourceDigest ||
      facts.manifestDigest !== pin.manifestDigest ||
      facts.entryContentDigest !== pin.entryContentDigest ||
      facts.artifactDigest !== origin.artifactDigest ||
      facts.publicationDigest !== origin.publicationDigest
    )
      throw new AppStoreError('app_store_source_drift');
  }

  start() {
    if (!this.closed) this.poller.start();
  }
  async tick() {
    if (this.closed) return;
    if (!this.flight)
      this.flight = this.work().finally(() => {
        this.flight = undefined;
      });
    return this.flight;
  }
  private async work() {
    const installations = await this.installations.list(this.host.owner);
    for (const installation of installations) {
      if (this.closed) return;
      const scope = await this.scope(installation.id, installation);
      if (scope) await this.workScope(scope, installations);
    }
  }
  private async workScope(
    scope: AppStorePreparationScope,
    installations: readonly AppStoreInstallation[]
  ) {
    if (this.closed) return;
    // Restart recovery re-prepares through the ledger; never silently accepts an old process receipt.
    const live = await this.probe().catch(() => null);
    if (live)
      for (const installation of installations) {
        if (
          installation.desiredState !== 'enabled' ||
          installation.realizationState !== 'ready' ||
          !installation.effectiveRevisionId ||
          installation.target?.hostId !== scope.target.hostId ||
          !scope.supported.some((s) => s.itemId === installation.itemId)
        )
          continue;
        const revision = await this.installations.getRevision(
          scope.owner,
          installation.effectiveRevisionId
        );
        if (
          !revision ||
          revision.evidence.preparation?.implementations.some(
            (i) => i.incarnation === live.incarnation
          )
        )
          continue;
        const plan = await this.installations.getPlan(scope.owner, revision.planId);
        if (!plan) continue;
        try {
          for (const node of plan.graph)
            await this.installedFacts(scope.owner, revision, plan, live.service, node);
          await this.installations.control(scope.owner, installation.id, {
            action: 'enable',
            expectedRevision: installation.controlRevision,
            idempotencyKey: `skill-host-recover:${live.incarnation}:${installation.id}:${revision.id}`
          });
        } catch (error) {
          // A revoked source stays unavailable; it must not block other installations' cleanup.
          if (!(error instanceof AppStoreError)) throw error;
        }
      }
    const operation = await this.installations.claimPreparation(10_000, scope);
    if (!operation) return;
    let lease = true;
    let renewal: Promise<void> | undefined;
    const timer = setInterval(() => {
      if (!renewal)
        renewal = this.installations
          .renewPreparation(operation.id, operation.attempt, 10_000, scope)
          .then(
            (valid) => {
              lease &&= valid;
            },
            () => {
              lease = false;
            }
          )
          .finally(() => {
            renewal = undefined;
          });
    }, 2000);
    timer.unref();
    try {
      const cleanup = operation.action === 'disable' || operation.action === 'uninstall';
      let incarnation = this.releaseIncarnation;
      const implementations: NonNullable<
        AppStoreRealizationEvidence['preparation']
      >['implementations'] = [];
      const composed = operation.preparationBindings!.some(
        (binding) => binding.components !== undefined
      );
      const implementation = (
        abi: string,
        current: string,
        bindings: NonNullable<typeof operation.preparationBindings>
      ) => ({
        entryId: 'keeco-plugin-resources',
        name: '@keeco/plugin-platform/resources',
        version: '1',
        abi,
        incarnation: current,
        ...(composed
          ? {
              parts: bindings.flatMap((binding) =>
                (binding.components?.length
                  ? binding.components.map((part) => part.key)
                  : [null]
                ).map((componentKey) => ({
                  itemId: binding.itemId,
                  versionId: binding.versionId,
                  componentKey
                }))
              )
            }
          : {})
      });
      if (cleanup)
        implementations.push(
          implementation(
            'keeco-native-skill-release-v1',
            incarnation,
            operation.preparationBindings!
          )
        );
      if (!cleanup) {
        const plan =
          operation.planId && (await this.installations.getPlan(scope.owner, operation.planId));
        if (!plan) throw new AppStoreError('app_store_not_found');
        const installation = await this.installations.get(scope.owner, operation.installationId);
        const retained =
          installation?.effectiveRevisionId &&
          (await this.installations.getRevision(scope.owner, installation.effectiveRevisionId));
        const retainedPlan =
          retained && (await this.installations.getPlan(scope.owner, retained.planId));
        const recovering =
          operation.action === 'enable' &&
          retained &&
          retainedPlan &&
          JSON.stringify(retainedPlan.graph) === JSON.stringify(plan.graph);
        for (const node of plan.graph) {
          let abi = 'keeco-native-inline-skill-v1';
          if (recovering && retained) {
            const consumer = await this.probe();
            const installed = await this.installedFacts(
              scope.owner,
              retained,
              plan,
              consumer.service,
              node
            );
            incarnation = consumer.incarnation;
            abi = installed.abi;
          } else {
            const supported = await this.requireSupported(
              scope.owner,
              { itemId: node.itemId, versionId: node.versionId, host: plan.host },
              scope.target
            );
            incarnation = supported.live.incarnation;
            const resolver = await this.resolver(node.itemId, node.versionId);
            if (resolver === this.host.externalSource) {
              if (!this.installations.withPreparationCommitGuard)
                throw new AppStoreError('app_store_host_unavailable');
              await this.installations.withPreparationCommitGuard(operation, scope, () =>
                resolver.preparePublished(
                  scope.owner,
                  node.itemId,
                  node.versionId,
                  supported.live.service
                )
              );
              abi = 'keeco-scanned-skill-v1';
            }
          }
          const binding = operation.preparationBindings!.find(
            (part) => part.itemId === node.itemId && part.versionId === node.versionId
          );
          if (!binding) throw new AppStoreError('app_store_receipt_invalid');
          implementations.push(implementation(abi, incarnation, [binding]));
        }
        const current = await this.probe();
        if (implementations.some((value) => value.incarnation !== current.incarnation))
          throw new AppStoreError('app_store_host_unavailable');
      }
      if (
        this.closed ||
        !lease ||
        !(await this.installations.renewPreparation(operation.id, operation.attempt, 10_000, scope))
      )
        return;
      const complete = () =>
        this.installations.completePreparation(
          operation.id,
          operation.attempt,
          {
            kind: 'cordis',
            reference: `keeco-native-skill/${incarnation}`,
            preparation: {
              owner: operation.owner,
              target: scope.target,
              operationId: operation.id,
              installationId: operation.installationId,
              attempt: operation.attempt,
              controlRevision: operation.controlRevision,
              planId: operation.planId,
              bindings: operation.preparationBindings!,
              implementations
            }
          },
          scope
        );
      if (cleanup) await complete();
      else {
        const consumer = await this.probe();
        if (implementations.some((value) => value.incarnation !== consumer.incarnation))
          throw new AppStoreError('app_store_host_unavailable');
        await consumer.service.withReadCommitGuard(this.host.tenantId, async () => {
          // Re-read every actual source inside the retained owner-state guard.
          // This includes restart recovery without depending on market availability.
          for (const binding of operation.preparationBindings!) {
            const resolver = await this.resolver(binding.itemId, binding.versionId);
            const facts = await resolver.resolveInstalled(
              scope.owner,
              binding.itemId,
              binding.versionId,
              consumer.service
            );
            if (facts.tenantId !== this.host.tenantId)
              throw new AppStoreError('app_store_forbidden');
          }
          if (this.closed || (await this.probe()).incarnation !== consumer.incarnation)
            throw new AppStoreError('app_store_host_unavailable');
          return complete();
        });
      }
    } catch (error) {
      if (!this.closed && lease)
        await this.installations.failPreparation(
          operation.id,
          operation.attempt,
          error instanceof AppStoreError ? error.code : 'app_store_host_unavailable',
          scope
        );
    } finally {
      clearInterval(timer);
      await renewal;
    }
  }
  async dispose() {
    this.closed = true;
    this.poller.dispose();
    await this.flight;
  }
}
