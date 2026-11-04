import { newEntityId } from '@keeco/ids';
import {
  AppStoreError,
  sameOwner,
  type AppStoreCatalog,
  type AppStoreInstallations
} from '@keeco/app-store';
import type {
  AppStoreOperation,
  AppStoreOwner,
  AppStorePlan,
  AppStorePlanInput,
  AppStorePreparationScope,
  AppStorePreparationTarget
} from '@keeco/contracts';
import { osAppStoreDescriptionHistory } from './app-store-os-definitions.js';
import { AppStorePreparationPoller } from './app-store-preparation-poller.js';

export interface OsAppNativeHost {
  owner: AppStoreOwner;
  target: AppStorePreparationTarget;
  probe(): Promise<{ incarnation: string; version: string; entryId: string }>;
  /** Shipped OS source key, selected only by the trusted host composition. */
  key: 'photos' | 'contacts' | 'calendar' | 'sms';
  /** Owner/device and native lifetime guards span the original installation receipt commit. */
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
const ABI = 'keeco-os-application-v1';

/** Prepares a live OS adapter in the original installation ledger. Never requests OS permission. */
export class AppStoreOsHost {
  private closed = false;
  private flight: Promise<void> | undefined;
  private readonly releaseIncarnation = newEntityId();
  private readonly poller = new AppStorePreparationPoller(() => this.tick());
  constructor(
    private readonly catalog: AppStoreCatalog,
    private readonly installations: AppStoreInstallations,
    readonly host: OsAppNativeHost
  ) {}
  private async probe() {
    if (
      this.closed ||
      this.host.owner.kind !== 'local-owner' ||
      this.host.target.kind !== 'local-device' ||
      !['desktop', 'mobile'].includes(this.host.target.host)
    )
      throw new AppStoreError('app_store_host_unavailable');
    const live = await this.host.probe();
    if (this.closed || live.version !== '1.0.0' || !live.incarnation)
      throw new AppStoreError('app_store_host_unavailable');
    return live;
  }
  private async scope(): Promise<AppStorePreparationScope> {
    const supported: AppStorePreparationScope['supported'] = [];
    for (const description of osAppStoreDescriptionHistory().filter(
      (entry) =>
        entry.sourceKey === this.host.key &&
        entry.version.manifest.hosts.includes(this.host.target.host)
    )) {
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
      input.host !== this.host.target.host ||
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
  private async prepared(plan: AppStorePlan) {
    if (!plan.target) throw new AppStoreError('app_store_target_required');
    const live = await this.requireSupported(plan.owner, plan, plan.target);
    if (plan.graph.length !== 1 || plan.graph[0]?.itemId !== plan.itemId)
      throw new AppStoreError('app_store_configuration_invalid');
    if ((await this.probe()).incarnation !== live.incarnation)
      throw new AppStoreError('app_store_host_unavailable');
    return live;
  }
  /** Consumers keep the original revision; ordinary updates do not replace a running binding. */
  async resolve(owner: AppStoreOwner, installationId: string, revisionId?: string) {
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
    const live = await this.prepared(plan);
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
    const installed = (await this.installations.list(scope.owner)).filter(
      (row) => row.itemId === scope.supported[0]!.itemId
    );
    if (!installed.length) return;
    const live = installed.some((row) => row.desiredState === 'enabled')
      ? await this.probe().catch(() => null)
      : null;
    if (live)
      for (const installation of installed) {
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
          await this.prepared(plan);
          await this.installations.control(scope.owner, installation.id, {
            action: 'enable',
            expectedRevision: installation.controlRevision,
            idempotencyKey: `os-host-recover:${live.incarnation}:${installation.id}:${revision.id}`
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
      const prepared = cleanup ? null : await this.prepared(plan as AppStorePlan);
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
        if (!cleanup && (await this.prepared(plan as AppStorePlan)).incarnation !== incarnation)
          throw new AppStoreError('app_store_host_unavailable');
        const completed = await this.installations.completePreparation(
          operation.id,
          operation.attempt,
          {
            kind: 'cordis',
            reference: `keeco-os-application/${incarnation}`,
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
                  entryId: prepared?.entryId ?? 'keeco-os-application-release',
                  name: '@keeco/plugins/builtin/system-apps',
                  version: '1.0.0',
                  abi: cleanup ? 'keeco-os-application-release-v1' : ABI,
                  incarnation
                }
              ]
            }
          },
          scope
        );
        if (!completed) throw new AppStoreError('app_store_operation_stale');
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
