import { newEntityId } from '@keeco/ids';
import {
  AppStoreError,
  sameOwner,
  type AppStoreCatalog,
  type AppStoreInstallations
} from '@keeco/plugin-platform/resources';
import type {
  AppStoreOperation,
  AppStoreOwner,
  AppStorePlan,
  AppStorePlanInput,
  AppStorePreparationScope,
  AppStorePreparationTarget
} from '@keeco/contracts';
import { feishuInstalledDescriptions } from './calendar-releases.js';
import { ResourcePreparationPoller } from '../../composition/resource-preparation-poller.js';

/** Enable has a new control plan ID, but may retain the exact admitted graph.
 * Never use a failed candidate or another installation to establish retention. */
export function retainsFeishuConfiguration(
  operation: AppStoreOperation,
  plan: AppStorePlan,
  retained: AppStorePlan | null
) {
  return (
    operation.action === 'enable' &&
    retained !== null &&
    sameOwner(plan.owner, retained.owner) &&
    plan.itemId === retained.itemId &&
    plan.versionId === retained.versionId &&
    JSON.stringify(plan.target) === JSON.stringify(retained.target) &&
    JSON.stringify(plan.graph) === JSON.stringify(retained.graph)
  );
}

export interface FeishuAppNativeHost {
  owner: AppStoreOwner;
  target: AppStorePreparationTarget;
  probe(): Promise<{ incarnation: string; version: string; entryId: string }>;
  /** Original reference/identity authority; no credential payload crosses this port. */
  credential(
    owner: AppStoreOwner,
    itemId: string,
    secretRef: string,
    configurationKey?: string
  ): Promise<void | {
    providerAppId: string;
    externalAccountId: string;
    tenantKey: string;
    identityKind: 'user' | 'app';
  }>;
  /** Container preparation retains its lease guard; credential/owner guards span the atomic receipt commit. */
  prepare(
    operation: AppStoreOperation,
    scope: AppStorePreparationScope,
    commit: () => Promise<void>
  ): Promise<void>;
  cleanup(
    operation: AppStoreOperation,
    scope: AppStorePreparationScope,
    commit: () => Promise<void>
  ): Promise<void>;
}
const ABI = 'keeco-feishu-application-v1';

/** Prepares the installed provider and isolated data container. Grants no domain rights. */
export class FeishuCalendarInstallationHost {
  private closed = false;
  private flight: Promise<void> | undefined;
  private readonly releaseIncarnation = newEntityId();
  private readonly poller = new ResourcePreparationPoller(() => this.tick());
  constructor(
    private readonly catalog: AppStoreCatalog,
    private readonly installations: AppStoreInstallations,
    readonly host: FeishuAppNativeHost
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
    if (this.closed || live.version !== '2.0.0' || !live.incarnation)
      throw new AppStoreError('app_store_host_unavailable');
    return live;
  }
  private async scope(): Promise<AppStorePreparationScope> {
    const supported: AppStorePreparationScope['supported'] = [];
    for (const description of feishuInstalledDescriptions()) {
      const mapped = await this.catalog.findSource(
        this.host.owner,
        description.sourceIdentity,
        description.sourceKey,
        description.revision
      );
      if (!mapped?.source) continue;
      const { itemId: _item, versionId: _version, ...source } = mapped.source;
      if (JSON.stringify(source) !== JSON.stringify(description))
        throw new AppStoreError('app_store_source_drift');
      supported.push({ itemId: mapped.item.id, versionId: mapped.source.versionId });
    }
    if (!supported.length) throw new AppStoreError('app_store_host_unavailable');
    return {
      owner: this.host.owner,
      target: this.host.target,
      supported
    };
  }
  async requireSupported(
    owner: AppStoreOwner,
    input: Pick<AppStorePlanInput, 'itemId' | 'versionId' | 'host'>,
    target: AppStorePreparationTarget
  ) {
    if (
      !sameOwner(owner, this.host.owner) ||
      input.host !== 'desktop' ||
      target.kind !== this.host.target.kind ||
      target.host !== this.host.target.host ||
      target.hostId !== this.host.target.hostId
    )
      throw new AppStoreError('app_store_host_unavailable');
    const scope = await this.scope();
    const version = await this.catalog.getVersion(owner, input.itemId, input.versionId);
    if (
      !scope.supported.some(
        (row) => row.itemId === input.itemId && row.versionId === input.versionId
      ) ||
      !version ||
      version.revokedAt
    )
      throw new AppStoreError('app_store_admission_denied');
    return this.probe();
  }
  private async prepared(plan: AppStorePlan, validateAdditional = true) {
    if (!plan.target) throw new AppStoreError('app_store_target_required');
    const live = await this.requireSupported(plan.owner, plan, plan.target);
    const value = plan.graph.find((row) => row.itemId === plan.itemId)?.settings.credential;
    if (plan.graph.length !== 1 || !value || typeof value !== 'object' || !('secretRef' in value))
      throw new AppStoreError('app_store_configuration_invalid');
    const identity = await this.host.credential(plan.owner, plan.itemId, value.secretRef);
    const additional = plan.graph[0]!.settings.applicationCredential;
    if (validateAdditional && additional !== undefined) {
      if (!additional || typeof additional !== 'object' || !('secretRef' in additional))
        throw new AppStoreError('app_store_configuration_invalid');
      const application = await this.host.credential(
        plan.owner,
        plan.itemId,
        additional.secretRef,
        'applicationCredential'
      );
      if (
        !identity ||
        !application ||
        application.identityKind !== 'app' ||
        application.providerAppId !== identity.providerAppId ||
        application.tenantKey !== identity.tenantKey
      )
        throw new AppStoreError('app_store_external_identity_mismatch');
    }
    if ((await this.probe()).incarnation !== live.incarnation)
      throw new AppStoreError('app_store_host_unavailable');
    return live;
  }
  async validatePlan(plan: AppStorePlan) {
    await this.prepared(plan);
  }
  /** Installation management may inspect a lost/expired authorization in order
   * to recover it. This method never authorizes provider data access. */
  async inspect(owner: AppStoreOwner, installationId: string, revisionId?: string) {
    if (!sameOwner(owner, this.host.owner)) throw new AppStoreError('app_store_forbidden');
    const scope = await this.scope();
    const revision = await this.installations.getAdmittedRevision(
      owner,
      installationId,
      scope,
      revisionId
    );
    const installation = await this.installations.get(owner, installationId);
    if (!installation || !revision) throw new AppStoreError('app_store_host_unavailable');
    const plan = await this.installations.getPlan(owner, revision.planId);
    if (!plan) throw new AppStoreError('app_store_not_found');
    if (!plan.target) throw new AppStoreError('app_store_target_required');
    const live = await this.requireSupported(owner, plan, plan.target);
    const effective =
      installation.effectiveRevisionId &&
      (await this.installations.getRevision(owner, installation.effectiveRevisionId));
    if (
      !effective ||
      !effective.evidence.preparation?.implementations.some(
        (row) => row.abi === ABI && row.incarnation === live.incarnation
      )
    )
      throw new AppStoreError('app_store_host_unavailable');
    if (
      (await this.installations.getAdmittedRevision(owner, installationId, scope, revisionId))
        ?.id !== revision.id
    )
      throw new AppStoreError('app_store_operation_stale');
    return { installation, revision, plan, scope };
  }
  /** Consumers keep the original revision; ordinary updates do not replace a running binding. */
  async resolve(owner: AppStoreOwner, installationId: string, revisionId?: string) {
    const facts = await this.inspect(owner, installationId, revisionId);
    // This consumer uses the primary identity only. Optional application grants
    // remain independently checked by their own consumers, not readiness gates
    // that disable unrelated user reads after an optional grant is revoked.
    await this.prepared(facts.plan, false);
    return facts;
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
    const scope = await this.scope();
    const live = await this.probe().catch(() => null);
    if (live)
      for (const installation of await this.installations.list(scope.owner)) {
        if (this.closed) return;
        if (
          installation.itemId !== scope.supported[0]!.itemId ||
          installation.desiredState !== 'enabled' ||
          installation.realizationState !== 'ready' ||
          !installation.effectiveRevisionId
        )
          continue;
        const revision = await this.installations.getRevision(
          scope.owner,
          installation.effectiveRevisionId
        );
        if (
          !revision ||
          revision.evidence.preparation?.implementations.some(
            (row) => row.abi === ABI && row.incarnation === live.incarnation
          )
        )
          continue;
        try {
          const plan = await this.installations.getPlan(scope.owner, revision.planId);
          if (!plan) continue;
          await this.prepared(plan, false);
          await this.installations.control(scope.owner, installation.id, {
            action: 'enable',
            expectedRevision: installation.controlRevision,
            idempotencyKey: `feishu-host-recover:${live.incarnation}:${installation.id}:${revision.id}`
          });
        } catch (error) {
          if (!(error instanceof AppStoreError)) throw error;
        }
      }
    if (this.closed) return;
    const operation = await this.installations.claimPreparation(10_000, scope);
    if (!operation) return;
    let lease = true,
      renewal: Promise<void> | undefined;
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
      const plan =
        operation.planId && (await this.installations.getPlan(scope.owner, operation.planId));
      if (!cleanup && !plan) throw new AppStoreError('app_store_not_found');
      const current = await this.installations.get(operation.owner, operation.installationId);
      const retained = current?.effectiveRevisionId
        ? await this.installations.getRevision(operation.owner, current.effectiveRevisionId)
        : null;
      // Re-prepare the exact previously admitted immutable configuration after
      // restart/enable. This does not reactivate any external authorization.
      const retainedPlan = retained
        ? await this.installations.getPlan(operation.owner, retained.planId)
        : null;
      const retainedBinding = !!plan && retainsFeishuConfiguration(operation, plan, retainedPlan);
      const prepared = cleanup ? null : await this.prepared(plan as AppStorePlan, !retainedBinding);
      const incarnation = prepared?.incarnation ?? this.releaseIncarnation;
      const commit = async () => {
        if (
          this.closed ||
          !lease ||
          !(await this.installations.renewPreparation(
            operation.id,
            operation.attempt,
            10_000,
            scope
          ))
        )
          throw new AppStoreError('app_store_operation_stale');
        if (
          !cleanup &&
          (await this.prepared(plan as AppStorePlan, !retainedBinding)).incarnation !== incarnation
        )
          throw new AppStoreError('app_store_host_unavailable');
        await this.installations.completePreparation(
          operation.id,
          operation.attempt,
          {
            kind: 'cordis',
            reference: `keeco-feishu-application/${incarnation}`,
            preparation: {
              owner: operation.owner,
              target: scope.target,
              operationId: operation.id,
              installationId: operation.installationId,
              attempt: operation.attempt,
              controlRevision: operation.controlRevision,
              planId: operation.planId,
              bindings: operation.preparationBindings!,
              implementations: [
                {
                  entryId: prepared?.entryId ?? 'keeco-feishu-application-release',
                  name: '@keeco/plugins/feishu',
                  version: '2.0.0',
                  abi: cleanup ? 'keeco-feishu-application-release-v1' : ABI,
                  incarnation
                }
              ]
            }
          },
          scope
        );
      };
      await (cleanup
        ? this.host.cleanup(operation, scope, commit)
        : this.host.prepare(operation, scope, commit));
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
