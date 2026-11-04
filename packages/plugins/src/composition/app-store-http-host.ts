import { AppStorePreparationPoller } from './app-store-preparation-poller.js';
import { newEntityId } from '@keeco/ids';
import {
  AppStoreError,
  sameOwner,
  type AppStoreCatalog,
  type AppStoreInstallations
} from '@keeco/app-store';
import type {
  AppStoreOwner,
  AppStorePlan,
  AppStorePlanInput,
  AppStorePreparationScope,
  AppStorePreparationTarget
} from '@keeco/contracts';
import {
  HTTP_APP_SOURCE_KEY,
  HTTP_APP_REVISION,
  httpAppDescription
} from './app-store-http-definition.js';

export interface HttpAppCredentialBinding {
  secretRef: string;
  connectionId: string;
  tenantId: string;
}
export interface HttpAppNativeHost {
  owner: AppStoreOwner;
  target: AppStorePreparationTarget;
  /** Actual registered provider/consumer identities and current Cordis lifetime. */
  probe(): Promise<{ incarnation: string; version: string }>;
  credential(
    owner: AppStoreOwner,
    itemId: string,
    secretRef: string
  ): Promise<HttpAppCredentialBinding>;
}
const ABI = 'keeco-http-application-v1';
export interface HttpAppStoreBinding {
  installationId: string;
  itemId: string;
  revisionId: string;
  versionId: string;
  artifactDigest: string;
}

/** Explicit installs use the original preparation ledger. No credential copies or new runtime. */
export class AppStoreHttpHost {
  private closed = false;
  private readonly poller = new AppStorePreparationPoller(() => this.tick());
  private flight: Promise<void> | undefined;
  private readonly releaseIncarnation = newEntityId();
  constructor(
    private readonly catalog: AppStoreCatalog,
    private readonly installations: AppStoreInstallations,
    readonly host: HttpAppNativeHost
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
    if (this.closed || live.version !== '2.0.0')
      throw new AppStoreError('app_store_host_unavailable');
    return live;
  }
  private async mapping() {
    const mapping = await this.catalog.findSource(
      this.host.owner,
      'keeco.native-descriptions',
      HTTP_APP_SOURCE_KEY,
      HTTP_APP_REVISION
    );
    if (!mapping?.source) throw new AppStoreError('app_store_host_unavailable');
    const { itemId: _item, versionId: _version, ...source } = mapping.source;
    if (JSON.stringify(source) !== JSON.stringify(httpAppDescription()))
      throw new AppStoreError('app_store_source_drift');
    return mapping;
  }
  private async scope(): Promise<AppStorePreparationScope> {
    const mapped = await this.mapping();
    return {
      owner: this.host.owner,
      target: this.host.target,
      supported: [{ itemId: mapped.item.id, versionId: mapped.source!.versionId }]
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
    const live = await this.probe(),
      mapping = await this.mapping();
    const version = await this.catalog.getVersion(owner, input.itemId, input.versionId);
    if (
      mapping.item.id !== input.itemId ||
      mapping.source!.versionId !== input.versionId ||
      !version ||
      version.revokedAt
    )
      throw new AppStoreError('app_store_admission_denied');
    return live;
  }
  private async prepared(plan: AppStorePlan) {
    if (!plan.target) throw new AppStoreError('app_store_target_required');
    const live = await this.requireSupported(plan.owner, plan, plan.target);
    const root = plan.graph.find((node) => node.itemId === plan.itemId);
    const value = root?.settings.credential;
    if (plan.graph.length !== 1 || !value || typeof value !== 'object' || !('secretRef' in value))
      throw new AppStoreError('app_store_configuration_invalid');
    const credential = await this.host.credential(plan.owner, plan.itemId, value.secretRef);
    if (credential.secretRef !== value.secretRef) throw new AppStoreError('app_store_forbidden');
    if ((await this.probe()).incarnation !== live.incarnation)
      throw new AppStoreError('app_store_host_unavailable');
    return { live, credential };
  }
  async resolve(owner: AppStoreOwner, installationId: string, revisionId?: string) {
    if (!sameOwner(owner, this.host.owner)) throw new AppStoreError('app_store_forbidden');
    const scope = await this.scope();
    const installation = await this.installations.get(owner, installationId);
    const revision = await this.installations.getAdmittedRevision(
      owner,
      installationId,
      scope,
      revisionId
    );
    if (!installation || !revision) throw new AppStoreError('app_store_host_unavailable');
    const plan = await this.installations.getPlan(owner, revision.planId);
    if (!plan) throw new AppStoreError('app_store_not_found');
    const prepared = await this.prepared(plan);
    const effective =
      installation.effectiveRevisionId &&
      (await this.installations.getRevision(owner, installation.effectiveRevisionId));
    if (
      !effective ||
      !effective.evidence.preparation?.implementations.some(
        (entry) => entry.abi === ABI && entry.incarnation === prepared.live.incarnation
      )
    )
      throw new AppStoreError('app_store_host_unavailable');
    const current = await this.installations.getAdmittedRevision(
      owner,
      installationId,
      scope,
      revisionId
    );
    if (current?.id !== revision.id) throw new AppStoreError('app_store_operation_stale');
    return { installation, revision, plan, scope, ...prepared };
  }
  async binding(owner: AppStoreOwner, installationId: string) {
    const resolved = await this.resolve(owner, installationId);
    const version = await this.catalog.getVersion(
      owner,
      resolved.plan.itemId,
      resolved.plan.versionId
    );
    if (!version || version.revokedAt) throw new AppStoreError('app_store_admission_denied');
    return {
      binding: {
        installationId,
        itemId: resolved.plan.itemId,
        revisionId: resolved.revision.id,
        versionId: resolved.plan.versionId,
        artifactDigest: version.artifactDigest
      } satisfies HttpAppStoreBinding,
      credential: resolved.credential
    };
  }
  /** Accepted runs retain their original revision/configuration; current admission still applies. */
  async assertBinding(owner: AppStoreOwner, binding: HttpAppStoreBinding, connectionId: string) {
    const current = await this.resolve(owner, binding.installationId, binding.revisionId);
    const original = await this.installations.getRevision(owner, binding.revisionId);
    const plan = original && (await this.installations.getPlan(owner, original.planId));
    const version = await this.catalog.getVersion(owner, binding.itemId, binding.versionId);
    if (
      !original ||
      original.installationId !== binding.installationId ||
      !plan ||
      plan.itemId !== binding.itemId ||
      plan.versionId !== binding.versionId ||
      !version ||
      version.revokedAt ||
      version.artifactDigest !== binding.artifactDigest ||
      !original.evidence.preparation?.implementations.some(
        (entry) => entry.entryId === 'keeco-connectors-http-request' && entry.abi === ABI
      )
    )
      throw new AppStoreError('app_store_admission_denied');
    const selected = await this.prepared(plan);
    if (
      selected.credential.connectionId !== connectionId ||
      selected.live.incarnation !== current.live.incarnation ||
      (
        await this.installations.getAdmittedRevision(
          owner,
          binding.installationId,
          current.scope,
          binding.revisionId
        )
      )?.id !== current.revision.id
    )
      throw new AppStoreError('app_store_admission_denied');
    return selected.credential;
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
            (entry) => entry.abi === ABI && entry.incarnation === live.incarnation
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
            idempotencyKey: `http-host-recover:${live.incarnation}:${installation.id}:${revision.id}`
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
      let incarnation = this.releaseIncarnation;
      if (!cleanup) {
        const plan =
          operation.planId && (await this.installations.getPlan(scope.owner, operation.planId));
        if (!plan) throw new AppStoreError('app_store_not_found');
        incarnation = (await this.prepared(plan)).live.incarnation;
      }
      if (
        this.closed ||
        !lease ||
        !(await this.installations.renewPreparation(operation.id, operation.attempt, 10_000, scope))
      )
        return;
      await this.installations.completePreparation(
        operation.id,
        operation.attempt,
        {
          kind: 'cordis',
          reference: `keeco-http-application/${incarnation}`,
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
                entryId: 'keeco-connectors-http-request',
                name: '@keeco/plugins/builtin/connectors/http-request/connector',
                version: '2.0.0',
                abi: cleanup ? 'keeco-http-application-release-v1' : ABI,
                incarnation
              }
            ]
          }
        },
        scope
      );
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
