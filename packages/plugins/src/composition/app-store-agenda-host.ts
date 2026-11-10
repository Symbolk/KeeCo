import { isDeepStrictEqual } from 'node:util';
import { AppStorePreparationPoller } from './app-store-preparation-poller.js';
import { previouslyPublishedTodoSharing } from './app-store-todos-history.js';
import { newEntityId } from '@keeco/ids';
import {
  AppStoreError,
  publicationBinding,
  sameOwner,
  type AppStoreCatalog,
  type AppStoreInstallations
} from '@keeco/app-store';
import type {
  AppStoreInstallation,
  AppStoreOwner,
  AppStorePlanInput,
  AppStorePreparationTarget,
  AppStorePreparationScope,
  AppStoreRealizationEvidence
} from '@keeco/contracts';
import {
  AGENDA_NATIVE_REVISION,
  AGENDA_COMPATIBLE_REVISIONS,
  AGENDA_HOST_ABI,
  nativeAppStoreDescriptionHistory
} from './app-store-native-definitions.js';
import type { NativeAppStoreSource } from './app-store-native.js';

/** Resolves only the owned, byte-verified shipped identity. Retained/revoked
 * descriptions may identify existing data; this grants no runtime admission. */
export interface BuiltinHostDefinition {
  key:
    | 'agenda'
    | 'todos'
    | 'notifications'
    | 'files'
    | 'documents'
    | 'meeting'
    | 'sessions'
    | 'projects'
    | 'directory'
    | 'data'
    | 'whiteboard';
  revision: string;
  compatible: readonly string[];
  hosts: readonly ('desktop' | 'mobile' | 'web')[];
  legacy?: readonly string[];
  path: string;
  abi: { entryId: string; name: string; version: string; abi: string };
}
export const agendaHostDefinition: BuiltinHostDefinition = {
  key: 'agenda',
  revision: AGENDA_NATIVE_REVISION,
  compatible: AGENDA_COMPATIBLE_REVISIONS,
  hosts: ['desktop'],
  path: '/session/agenda',
  abi: AGENDA_HOST_ABI
};
export const projectsHostDefinition: BuiltinHostDefinition = {
  key: 'projects',
  revision: '2026.11.01.2',
  compatible: ['2026.11.01.1', '2026.11.01.2'],
  legacy: ['2026.10.31.1'],
  hosts: ['desktop'],
  path: '/projects',
  abi: {
    entryId: 'personal-local-sessions',
    name: '@keeco/personal-local-sessions',
    version: '0.1.0',
    abi: 'keeco-projects-local-v1'
  }
};
export const directoryHostDefinition: BuiltinHostDefinition = {
  key: 'directory',
  revision: '2026.11.05.1',
  compatible: ['2026.11.01.1', '2026.11.01.2', '2026.11.05.1'],
  legacy: ['2026.10.31.1'],
  hosts: ['desktop'],
  path: '/contacts',
  abi: {
    entryId: 'keeco-personal-contacts',
    name: '@keeco/plugins/builtin/directory',
    version: '0.1.0',
    abi: 'keeco-directory-local-v1'
  }
};
export const findNativeProjectsApplication = (catalog: AppStoreCatalog, owner: AppStoreOwner) =>
  findNativeBuiltinApplication(catalog, owner, projectsHostDefinition);
export const findNativeDirectoryApplication = (catalog: AppStoreCatalog, owner: AppStoreOwner) =>
  findNativeBuiltinApplication(catalog, owner, directoryHostDefinition);
export const dataHostDefinition: BuiltinHostDefinition = {
  key: 'data',
  revision: '2026.11.01.1',
  compatible: ['2026.11.01.1'],
  legacy: ['2026.10.31.1'],
  hosts: ['desktop'],
  path: '/files/sources',
  abi: {
    entryId: 'keeco-data-chat',
    name: '@keeco/plugins/builtin/data',
    version: '0.1.0',
    abi: 'keeco-data-local-v1'
  }
};
export const findNativeDataApplication = (catalog: AppStoreCatalog, owner: AppStoreOwner) =>
  findNativeBuiltinApplication(catalog, owner, dataHostDefinition);
export const todosHostDefinition: BuiltinHostDefinition = {
  key: 'todos',
  revision: '2026.11.11.1',
  compatible: ['2026.11.01.1', '2026.11.01.2', '2026.11.05.1', '2026.11.08.1', '2026.11.11.1'],
  hosts: ['desktop', 'mobile'],
  legacy: ['2026.10.31.1'],
  path: '/?homeView=todos',
  abi: {
    entryId: 'keeco-personal-todos',
    name: '@keeco/plugins/builtin/personal-todos',
    version: '0.1.0',
    abi: 'keeco-todos-local-v1'
  }
};
export const webTodosHostDefinition: BuiltinHostDefinition = {
  ...todosHostDefinition,
  compatible: ['2026.11.08.1', '2026.11.11.1'],
  legacy: [],
  hosts: ['web'],
  abi: { ...todosHostDefinition.abi, abi: 'keeco-todos-account-pg-v1' }
};
export const findNativeAgendaApplication = (catalog: AppStoreCatalog, owner: AppStoreOwner) =>
  findNativeBuiltinApplication(catalog, owner, agendaHostDefinition);
export const findNativeTodosApplication = (catalog: AppStoreCatalog, owner: AppStoreOwner) =>
  findNativeBuiltinApplication(catalog, owner, todosHostDefinition);
export const notificationsHostDefinition: BuiltinHostDefinition = {
  key: 'notifications',
  revision: '2026.11.01.1',
  compatible: ['2026.11.01.1'],
  legacy: ['2026.10.31.1'],
  hosts: ['desktop', 'mobile'],
  path: '/notifications',
  abi: {
    entryId: 'keeco-notifications',
    name: '@keeco/plugins/builtin/notifications',
    version: '0.1.0',
    abi: 'keeco-notifications-local-v1'
  }
};
export const filesHostDefinition: BuiltinHostDefinition = {
  key: 'files',
  revision: '2026.11.01.2',
  compatible: ['2026.11.01.1', '2026.11.01.2'],
  legacy: ['2026.10.31.1'],
  hosts: ['desktop', 'mobile'],
  path: '/files',
  abi: {
    entryId: 'keeco-personal-files',
    name: '@keeco/plugins/builtin/files',
    version: '0.1.0',
    abi: 'keeco-files-local-v1'
  }
};
export const documentsHostDefinition: BuiltinHostDefinition = {
  key: 'documents',
  revision: '2026.11.02.1',
  compatible: ['2026.11.01.1', '2026.11.02.1'],
  legacy: ['2026.10.31.1'],
  hosts: ['desktop', 'mobile'],
  path: '/files?type=document',
  abi: {
    entryId: 'keeco-office',
    name: '@keeco/plugins/builtin/office',
    version: '0.1.0',
    abi: 'keeco-documents-local-v1'
  }
};
export const whiteboardHostDefinition: BuiltinHostDefinition = {
  key: 'whiteboard',
  revision: '2026.11.01.1',
  compatible: ['2026.11.01.1'],
  legacy: ['2026.10.31.1'],
  hosts: ['desktop'],
  path: '/whiteboards',
  abi: {
    entryId: 'keeco-whiteboard',
    name: '@keeco/plugins/builtin/whiteboard',
    version: '0.1.0',
    abi: 'keeco-whiteboard-local-v1'
  }
};
export const findNativeWhiteboardApplication = (catalog: AppStoreCatalog, owner: AppStoreOwner) =>
  findNativeBuiltinApplication(catalog, owner, whiteboardHostDefinition);
export const meetingHostDefinition: BuiltinHostDefinition = {
  key: 'meeting',
  revision: '2026.11.01.1',
  compatible: ['2026.11.01.1'],
  legacy: ['2026.10.31.1'],
  hosts: ['desktop', 'mobile'],
  path: '/files/meetings',
  abi: {
    entryId: 'keeco-meeting',
    name: '@keeco/plugins/builtin/meeting',
    version: '0.1.0',
    abi: 'keeco-meeting-local-v1'
  }
};
export const findNativeMeetingApplication = (catalog: AppStoreCatalog, owner: AppStoreOwner) =>
  findNativeBuiltinApplication(catalog, owner, meetingHostDefinition);
export const sessionsHostDefinition: BuiltinHostDefinition = {
  key: 'sessions',
  revision: '2026.11.01.2',
  compatible: ['2026.11.01.2'],
  legacy: ['2026.10.31.1', '2026.11.01.1'],
  hosts: ['desktop'],
  path: '/session',
  abi: {
    entryId: 'personal-local-sessions',
    name: '@keeco/personal-local-sessions',
    version: '0.1.0',
    abi: 'keeco-sessions-local-v1'
  }
};
export const findNativeSessionsApplication = (catalog: AppStoreCatalog, owner: AppStoreOwner) =>
  findNativeBuiltinApplication(catalog, owner, sessionsHostDefinition);
export const findNativeDocumentsApplication = (catalog: AppStoreCatalog, owner: AppStoreOwner) =>
  findNativeBuiltinApplication(catalog, owner, documentsHostDefinition);
export const findNativeFilesApplication = (catalog: AppStoreCatalog, owner: AppStoreOwner) =>
  findNativeBuiltinApplication(catalog, owner, filesHostDefinition);
export const findNativeNotificationsApplication = (
  catalog: AppStoreCatalog,
  owner: AppStoreOwner
) => findNativeBuiltinApplication(catalog, owner, notificationsHostDefinition);
function shippedBuiltinDescriptions(key: BuiltinHostDefinition['key']) {
  return [previouslyPublishedTodoSharing(), ...nativeAppStoreDescriptionHistory()].filter(
    (entry) => entry.sourceKey === key
  );
}
export async function findNativeBuiltinApplication(
  catalog: AppStoreCatalog,
  owner: AppStoreOwner,
  spec: BuiltinHostDefinition
) {
  const revisions = new Set([...spec.compatible, ...(spec.legacy ?? [])]);
  const definitions = shippedBuiltinDescriptions(spec.key)
    .filter((entry) => revisions.has(entry.revision))
    .reverse();
  const shipped = new Set(definitions.map((entry) => JSON.stringify(entry)));
  for (const definition of definitions) {
    const mapped = await catalog.findSource(
      owner,
      definition.sourceIdentity,
      definition.sourceKey,
      definition.revision
    );
    if (!mapped?.source) continue;
    const { itemId, versionId, ...description } = mapped.source;
    const version = await catalog.getVersion(owner, itemId, versionId);
    const item = mapped.item;
    if (
      !sameOwner(item.owner, owner) ||
      itemId !== item.id ||
      !shipped.has(JSON.stringify(description)) ||
      description.sourceIdentity !== definition.sourceIdentity ||
      description.revision !== definition.revision ||
      JSON.stringify({
        kind: item.kind,
        name: item.name,
        summary: item.summary,
        publisherName: item.publisherName,
        visibility: item.visibility
      }) !== JSON.stringify(description.item) ||
      !version ||
      JSON.stringify({
        label: version.label,
        artifactDigest: version.artifactDigest,
        manifest: version.manifest
      }) !== JSON.stringify(description.version)
    )
      throw new AppStoreError('app_store_source_drift');
    return mapped;
  }
  return null;
}

type Implementation = NonNullable<
  AppStoreRealizationEvidence['preparation']
>['implementations'][number];
export interface AgendaNativeHost {
  readonly owner: AppStoreOwner;
  readonly target: AppStorePreparationTarget;
  /** Actual composition checks current Fiber, service identity, store and project foundation. */
  probe(): Promise<Implementation>;
}

/** Owned by AppStore's Cordis lifetime. The installation ledger remains readiness authority. */
export class AppStoreBuiltinHost {
  private readonly lifetime = new AbortController();
  private get closed() {
    return this.lifetime.signal.aborted;
  }
  private flight: Promise<void> | undefined;
  private readonly poller = new AppStorePreparationPoller(() => this.tick());
  private readonly consumerIncarnation = newEntityId();
  private recoveryDone = false;
  private readonly recoveredPreparations = new Set<string>();
  private initialized = false;
  private readonly descriptions: ReturnType<typeof nativeAppStoreDescriptionHistory>;
  constructor(
    private readonly catalog: AppStoreCatalog,
    private readonly installations: AppStoreInstallations,
    private readonly source: NativeAppStoreSource,
    readonly host: AgendaNativeHost,
    readonly definition: BuiltinHostDefinition = agendaHostDefinition
  ) {
    this.descriptions = shippedBuiltinDescriptions(definition.key);
  }
  private async scope(): Promise<AppStorePreparationScope | null> {
    const supported: AppStorePreparationScope['supported'] = [];
    for (const definition of this.descriptions) {
      const mapped = await this.catalog.findSource(
        this.host.owner,
        definition.sourceIdentity,
        definition.sourceKey,
        definition.revision
      );
      if (mapped?.source && mapped.source.artifact === definition.artifact)
        supported.push({ itemId: mapped.item.id, versionId: mapped.source.versionId });
    }
    return supported.length
      ? { owner: this.host.owner, target: this.host.target, supported }
      : null;
  }
  private async probe() {
    this.lifetime.signal.throwIfAborted();
    const live = await this.host.probe();
    this.lifetime.signal.throwIfAborted();
    if (
      live.entryId !== this.definition.abi.entryId ||
      live.name !== this.definition.abi.name ||
      live.version !== this.definition.abi.version ||
      live.abi !== this.definition.abi.abi
    )
      throw new AppStoreError('app_store_host_unavailable');
    return live;
  }
  async requireSupported(
    owner: AppStoreOwner,
    input: Pick<AppStorePlanInput, 'itemId' | 'versionId' | 'host'>,
    target: AppStorePreparationTarget,
    installed = false
  ) {
    if (
      !sameOwner(owner, this.host.owner) ||
      target.kind !== this.host.target.kind ||
      target.host !== this.host.target.host ||
      input.host !== target.host ||
      !this.definition.hosts.some((host) => host === target.host) ||
      target.hostId !== this.host.target.hostId
    )
      throw new AppStoreError('app_store_host_unavailable');
    const mapped = await this.catalog.getSource(owner, input.itemId, input.versionId);
    if (
      mapped?.sourceIdentity !== 'keeco.native-descriptions' ||
      mapped.sourceKey !== this.definition.key ||
      !this.definition.compatible.some((revision) => revision === mapped.revision)
    )
      throw new AppStoreError('app_store_host_unavailable');
    const version = await this.source.verifyHostVersion(
      owner,
      input.itemId,
      input.versionId,
      installed
    );
    if (!version) throw new AppStoreError('app_store_source_drift');
    if (!version.manifest.hosts.includes(target.host))
      throw new AppStoreError('app_store_host_unavailable');
    await this.probe();
  }
  start() {
    if (!this.closed) this.poller.start();
  }
  async tick() {
    if (this.closed) return;
    if (this.flight) return this.flight;
    this.flight = this.work()
      .catch((error: unknown) => {
        // A stopped host cannot publish readiness. Drain its own cancellation;
        // catalog, database and live-host failures still reach the caller.
        if (!this.closed || error !== this.lifetime.signal.reason) throw error;
      })
      .finally(() => {
        this.flight = undefined;
      });
    return this.flight;
  }
  private async legacyState(installation: AppStoreInstallation) {
    if (!this.definition.legacy?.length) return null;
    const operation = await this.installations.getOperation(
      installation.owner,
      installation.operationId
    );
    const effective = installation.effectiveRevisionId
      ? await this.installations.getRevision(installation.owner, installation.effectiveRevisionId)
      : null;
    const planId = operation?.planId ?? effective?.planId;
    const plan = planId ? await this.installations.getPlan(installation.owner, planId) : null;
    const versionId =
      plan?.versionId ??
      operation?.preparationBindings?.find((binding) => binding.itemId === installation.itemId)
        ?.versionId;
    if (!versionId || !operation) return null;
    const source = await this.catalog.getSource(installation.owner, installation.itemId, versionId);
    if (
      source?.sourceIdentity !== 'keeco.native-descriptions' ||
      source.sourceKey !== this.definition.key ||
      !this.definition.legacy.includes(source.revision)
    )
      return null;
    return { operation, versionId };
  }
  private async verifyLegacy(installation: AppStoreInstallation, versionId: string) {
    const version = await this.catalog.getVersion(
      installation.owner,
      installation.itemId,
      versionId
    );
    if (version?.revokedAt) throw new AppStoreError('app_store_version_revoked');
    if (
      !(await this.source.verify(
        await publicationBinding(this.catalog, installation.owner, installation.itemId, versionId)
      ))
    )
      throw new AppStoreError('app_store_source_drift');
  }
  private async work() {
    const scope = await this.scope();
    if (!scope || this.closed) return;
    if (!this.initialized) {
      const mapped = await this.catalog.findSource(
        scope.owner,
        'keeco.native-descriptions',
        this.definition.key,
        this.definition.revision
      );
      if (!mapped?.source) return;
      const prior = (await this.installations.list(scope.owner)).find(
        (item) => item.itemId === mapped.item.id
      );
      const legacy = prior ? await this.legacyState(prior) : null;
      // A historical in-flight intent is untouched until explicit owner recovery.
      if (
        legacy &&
        prior?.desiredState === 'enabled' &&
        ['pending', 'preparing'].includes(legacy.operation.phase)
      )
        return;
      const migrateLegacy = legacy && prior?.desiredState === 'enabled';
      // Existing stop/revoke decisions remain blocked; product startup never overwrites user intent.
      if (!prior || migrateLegacy) {
        if (migrateLegacy) await this.verifyLegacy(prior, legacy.versionId);
        const input = {
          itemId: mapped.item.id,
          versionId: mapped.source.versionId,
          host: scope.target.host,
          versionPolicy: 'fixed' as const,
          configuration: []
        };
        await this.requireSupported(scope.owner, input, scope.target);
        this.lifetime.signal.throwIfAborted();
        const plan = await this.installations.createPlan(scope.owner, input, scope.target);
        if (plan.expectedRevision !== (prior?.controlRevision ?? 0))
          throw new AppStoreError('app_store_revision_conflict');
        this.lifetime.signal.throwIfAborted();
        await this.installations.commit(
          scope.owner,
          plan.id,
          prior
            ? `builtin-migrate:${prior.id}:${prior.controlRevision}:${mapped.source.versionId}`
            : `builtin-initialize:${mapped.item.id}:${mapped.source.versionId}`
        );
      }
      this.initialized = true;
    }
    if (!this.recoveryDone) {
      const live = await this.probe().catch(() => null);
      if (live) {
        for (const installation of await this.installations.list(scope.owner)) {
          if (
            !installation.target ||
            installation.target.hostId !== scope.target.hostId ||
            installation.target.kind !== scope.target.kind ||
            installation.desiredState !== 'enabled' ||
            installation.realizationState !== 'ready' ||
            !installation.effectiveRevisionId
          )
            continue;
          const operation = await this.installations.getOperation(
            scope.owner,
            installation.operationId
          );
          const effective = await this.installations.getRevision(
            scope.owner,
            installation.effectiveRevisionId
          );
          if (
            operation?.phase !== 'succeeded' ||
            !effective ||
            effective.evidence.preparation?.implementations.some(
              (i) => i.incarnation === live.incarnation
            )
          )
            continue;
          const plan = await this.installations.getPlan(scope.owner, effective.planId);
          if (
            !plan ||
            !scope.supported.some((s) => s.itemId === plan.itemId && s.versionId === plan.versionId)
          )
            continue;
          await this.requireSupported(scope.owner, plan, scope.target);
          this.lifetime.signal.throwIfAborted();
          try {
            await this.installations.control(scope.owner, installation.id, {
              action: 'enable',
              expectedRevision: installation.controlRevision,
              idempotencyKey: `host-recover:${live.incarnation}:${installation.id}:${effective.id}`
            });
          } catch (error) {
            if (
              !(error instanceof AppStoreError) ||
              !['app_store_revision_conflict', 'app_store_operation_pending'].includes(error.code)
            )
              throw error;
          }
        }
        this.recoveryDone = true;
      }
    }
    await this.recoverTransientPreparation(scope);
    this.lifetime.signal.throwIfAborted();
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
      let live: Implementation;
      if (cleanup) {
        // Releasing this installation's binding does not dispose shared singleton services.
        // Original receipts name the binding even after source withdrawal or plugin disposal.
        live = {
          entryId: 'keeco-app-store',
          name: '@keeco/app-store',
          version: '1',
          abi: `keeco-${this.definition.key}-binding-release-v1`,
          incarnation: this.consumerIncarnation
        };
      } else {
        const plan =
          operation.planId && (await this.installations.getPlan(scope.owner, operation.planId));
        if (!plan) throw new AppStoreError('app_store_not_found');
        await this.requireSupported(scope.owner, plan, scope.target);
        live = await this.probe();
      }
      if (
        this.closed ||
        !lease ||
        !(await this.installations.renewPreparation(operation.id, operation.attempt, 10_000, scope))
      )
        return;
      this.lifetime.signal.throwIfAborted();
      await this.installations.completePreparation(
        operation.id,
        operation.attempt,
        {
          kind: 'cordis',
          reference: `keeco-${this.definition.key}-host/${live.incarnation}`,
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
                entryId: live.entryId,
                name: live.name,
                version: live.version,
                abi: live.abi,
                incarnation: live.incarnation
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
  private async recoverTransientPreparation(scope: AppStorePreparationScope) {
    for (const installation of await this.installations.list(scope.owner)) {
      if (
        installation.desiredState !== 'enabled' ||
        installation.realizationState !== 'failed' ||
        installation.target?.hostId !== scope.target.hostId ||
        installation.target.kind !== scope.target.kind ||
        installation.target.host !== scope.target.host ||
        !scope.supported.some((entry) => entry.itemId === installation.itemId) ||
        this.recoveredPreparations.has(installation.operationId)
      )
        continue;
      const operation = await this.installations.getOperation(
        scope.owner,
        installation.operationId
      );
      if (
        operation?.phase !== 'failed' ||
        operation.errorCode !== 'app_store_host_unavailable' ||
        !operation.planId
      )
        continue;
      // A healthy host may resume a transient preparation failure. Keep the
      // original plan/version and all publication, revocation and policy checks.
      if (!(await this.probe().catch(() => null))) return;
      const plan = await this.installations.getPlan(scope.owner, operation.planId);
      if (!plan) continue;
      await this.requireSupported(scope.owner, plan, scope.target);
      // At most one automatic retry per operation in this host lifetime.
      // A persistent failure remains visible and explicit recovery stays available.
      this.lifetime.signal.throwIfAborted();
      this.recoveredPreparations.add(operation.id);
      await this.installations.retry(scope.owner, operation.id);
    }
  }
  async planUpdate(
    owner: AppStoreOwner,
    itemId: string,
    versionId: string,
    expectedRevision: number
  ) {
    if (!sameOwner(owner, this.host.owner)) throw new AppStoreError('app_store_forbidden');
    const previous = (await this.installations.list(owner)).find(
      (item) => item.itemId === itemId && item.desiredState !== 'uninstalled'
    );
    // Updating never doubles as enable/recovery. A stopped app keeps its original intent.
    if (
      !previous ||
      previous.desiredState !== 'enabled' ||
      previous.controlRevision !== expectedRevision
    )
      throw new AppStoreError('app_store_revision_conflict');
    const current = await this.catalog.findSource(
      owner,
      'keeco.native-descriptions',
      this.definition.key,
      this.definition.revision
    );
    if (!current?.source || current.item.id !== itemId || current.source.versionId !== versionId)
      throw new AppStoreError('app_store_forbidden');
    const input = {
      itemId,
      versionId,
      host: this.host.target.host,
      versionPolicy: 'fixed' as const,
      configuration: []
    };
    await this.requireSupported(owner, input, this.host.target);
    const plan = await this.installations.createPlan(owner, input, this.host.target);
    if (plan.expectedRevision !== expectedRevision)
      throw new AppStoreError('app_store_revision_conflict');
    return plan;
  }
  async commitUpdate(owner: AppStoreOwner, itemId: string, planId: string, key: string) {
    if (!sameOwner(owner, this.host.owner)) throw new AppStoreError('app_store_forbidden');
    const plan = await this.installations.getPlan(owner, planId);
    if (!plan || plan.itemId !== itemId) throw new AppStoreError('app_store_forbidden');
    const replay = await this.installations.replayCommit(owner, planId, key);
    if (replay) return replay;
    const previous =
      plan.installationId && (await this.installations.get(owner, plan.installationId));
    if (
      !previous ||
      previous.desiredState !== 'enabled' ||
      previous.controlRevision !== plan.expectedRevision
    )
      throw new AppStoreError('app_store_revision_conflict');
    await this.requireSupported(owner, plan, this.host.target);
    const result = await this.installations.commit(owner, planId, key);
    await this.tick();
    return result;
  }
  async recover(owner: AppStoreOwner, itemId: string) {
    if (!sameOwner(owner, this.host.owner)) throw new AppStoreError('app_store_forbidden');
    const mapped = await this.catalog.findSource(
      owner,
      'keeco.native-descriptions',
      this.definition.key,
      this.definition.revision
    );
    if (!mapped?.source || mapped.item.id !== itemId)
      throw new AppStoreError('app_store_forbidden');
    const input = {
      itemId,
      versionId: mapped.source.versionId,
      host: this.host.target.host,
      versionPolicy: 'fixed' as const,
      configuration: []
    };
    await this.requireSupported(owner, input, this.host.target);
    const previous = (await this.installations.list(owner)).find(
      (item) => item.itemId === itemId && item.desiredState !== 'uninstalled'
    );
    if (!previous) {
      this.initialized = false;
      await this.tick();
      return;
    }
    const legacy = await this.legacyState(previous);
    if (legacy) {
      await this.verifyLegacy(previous, legacy.versionId);
      let current = previous;
      if (['pending', 'preparing'].includes(legacy.operation.phase)) {
        if (previous.desiredState === 'enabled')
          current = (
            await this.installations.control(owner, previous.id, {
              action: 'disable',
              expectedRevision: previous.controlRevision,
              idempotencyKey: `builtin-legacy-recover-stop:${previous.id}:${previous.controlRevision}`
            })
          ).installation;
        await this.tick();
        const cleanup = await this.installations.getOperation(owner, current.operationId);
        if (cleanup?.phase !== 'succeeded') throw new AppStoreError('app_store_operation_pending');
        current = (await this.installations.get(owner, previous.id))!;
      }
      const plan = await this.installations.createPlan(owner, input, this.host.target);
      if (plan.expectedRevision !== current.controlRevision)
        throw new AppStoreError('app_store_revision_conflict');
      await this.installations.commit(
        owner,
        plan.id,
        `builtin-legacy-recover:${current.id}:${current.controlRevision}`
      );
      this.initialized = true;
      await this.tick();
      return;
    }
    const operation = await this.installations.getOperation(owner, previous.operationId);
    // Recovery retains an existing fixed target. Only explicit update chooses the current version.
    const effective =
      previous.effectiveRevisionId &&
      (await this.installations.getRevision(owner, previous.effectiveRevisionId));
    const priorPlanId = operation?.planId ?? (effective ? effective.planId : undefined);
    const priorPlan = priorPlanId && (await this.installations.getPlan(owner, priorPlanId));
    if (priorPlan) input.versionId = priorPlan.versionId;
    await this.requireSupported(owner, input, this.host.target);
    if (operation?.phase === 'pending' || operation?.phase === 'preparing') {
      await this.tick();
      return;
    }
    if (previous.desiredState === 'disabled' && previous.effectiveRevisionId) {
      await this.installations.control(owner, previous.id, {
        action: 'enable',
        expectedRevision: previous.controlRevision,
        idempotencyKey: `builtin-recover:${previous.id}:${previous.controlRevision}`
      });
    } else if (previous.desiredState === 'uninstalled' || previous.desiredState === 'disabled') {
      const plan = await this.installations.createPlan(owner, input, this.host.target);
      await this.installations.commit(
        owner,
        plan.id,
        `builtin-recover:${previous.id}:${previous.controlRevision}`
      );
    } else if (operation?.phase === 'failed') await this.installations.retry(owner, operation.id);
    await this.tick();
  }
  /** Trusted todo implementations can serve multiple shipped manifests through the same ABI.
   * Consume the sealed preparation and plan for the requested revision, even after an update. */
  async admittedTodos(capability?: string, installationId?: string, retainedRevisionId?: string) {
    if (this.definition.key !== 'todos') return null;
    const { owner, target } = this.host;
    const live = await this.probe();
    const installations = installationId
      ? [await this.installations.get(owner, installationId)]
      : await this.installations.list(owner);
    for (const installation of installations) {
      if (
        !installation?.admissionOpen ||
        installation.desiredState !== 'enabled' ||
        !installation.effectiveRevisionId
      )
        continue;
      const revision = await this.installations.getRevision(
        owner,
        retainedRevisionId ?? installation.effectiveRevisionId
      );
      const preparation = revision?.evidence.preparation;
      const implementation = preparation?.implementations[0];
      if (
        !revision ||
        revision.installationId !== installation.id ||
        revision.evidence.kind !== 'cordis' ||
        !implementation ||
        revision.evidence.reference !== `keeco-todos-host/${implementation.incarnation}` ||
        implementation.entryId !== live.entryId ||
        implementation.name !== live.name ||
        implementation.abi !== live.abi ||
        implementation.version !== live.version
      )
        continue;
      const plan = await this.installations.getPlan(owner, revision.planId);
      const node = plan?.graph[0];
      if (
        !plan ||
        !node ||
        plan.graph.length !== 1 ||
        node.itemId !== installation.itemId ||
        node.versionId !== plan.versionId ||
        !node.manifest.hosts.includes(target.host) ||
        !this.descriptions.some(
          (definition) =>
            this.definition.compatible.includes(definition.revision) &&
            definition.version.artifactDigest === node.artifactDigest &&
            isDeepStrictEqual(definition.version.manifest, node.manifest)
        ) ||
        (capability && !node.manifest.permissions.includes(capability))
      )
        continue;
      const scope = {
        owner,
        target,
        supported: [{ itemId: node.itemId, versionId: node.versionId }]
      };
      const authorized = await this.installations.getAdmittedRevision(
        owner,
        installation.id,
        scope,
        retainedRevisionId
      );
      if (authorized?.id !== revision.id) continue;
      return {
        installation,
        scope,
        revision,
        plan,
        assertLive: async () => {
          if ((await this.probe()).incarnation !== live.incarnation)
            throw new AppStoreError('app_store_host_unavailable');
        }
      };
    }
    return null;
  }
  async admitted(capability?: string) {
    if (this.definition.key === 'todos') return this.admittedTodos(capability);
    const live = await this.probe(),
      scope = await this.scope();
    if (!scope) return null;
    for (const installation of await this.installations.list(scope.owner)) {
      if (!scope.supported.some((s) => s.itemId === installation.itemId)) continue;
      const revision = await this.installations.getAdmittedRevision(
        scope.owner,
        installation.id,
        scope
      );
      if (
        !revision?.evidence.preparation?.implementations.some(
          (i) => i.incarnation === live.incarnation
        )
      )
        continue;
      const plan = await this.installations.getPlan(scope.owner, revision.planId);
      if (!plan) continue;
      await this.requireSupported(scope.owner, plan, scope.target, true);
      if (capability && ['agenda.events.update', 'agenda.events.delete'].includes(capability)) {
        const version = await this.catalog.getVersion(scope.owner, plan.itemId, plan.versionId);
        if (this.definition.key !== 'agenda' || !version?.manifest.permissions.includes(capability))
          return null;
      }
      if (capability === 'session.attachment.read') {
        const version = await this.catalog.getVersion(scope.owner, plan.itemId, plan.versionId);
        if (
          this.definition.key !== 'files' ||
          !version?.manifest.permissions.includes('files.read') ||
          !version.manifest.capabilities.some(
            (entry) => entry.systemApp === 'files' && entry.operations.includes(capability)
          )
        )
          return null;
      }
      // Preparation can activate a revision after list() but before the admission read.
      // Bind the commit guard to the installation that actually owns that revision.
      const current =
        installation.effectiveRevisionId === revision.id
          ? installation
          : await this.installations.get(scope.owner, installation.id);
      if (
        !current?.admissionOpen ||
        current.desiredState !== 'enabled' ||
        current.effectiveRevisionId !== revision.id
      )
        continue;
      return {
        installation: current,
        revision,
        plan,
        scope,
        assertLive: async () => {
          if ((await this.probe()).incarnation !== live.incarnation)
            throw new AppStoreError('app_store_host_unavailable');
        }
      };
    }
    return null;
  }
  /** Validate an immutable declaration's revision against this currently live
   * host and the original installation owner. Re-preparation is not re-granting. */
  async retains(
    capability: string,
    reference: {
      ownerId: string;
      installationId: string;
      revisionId: string;
      versionId: string;
      controlRevision: number;
    },
    onlyReprepared = false
  ): Promise<boolean> {
    const original = structuredClone(reference);
    if (this.definition.key === 'todos') {
      const originalUse = await this.admittedTodos(
        capability,
        original.installationId,
        original.revisionId
      );
      const guard = this.installations.withUseCommitGuard;
      if (
        !originalUse ||
        !guard ||
        originalUse.scope.owner.kind !== 'local-owner' ||
        originalUse.scope.owner.id !== original.ownerId ||
        originalUse.plan.versionId !== original.versionId ||
        originalUse.revision.evidence.preparation?.controlRevision !== original.controlRevision
      )
        return false;
      return guard.call(
        this.installations,
        originalUse.installation,
        originalUse.scope,
        async () => {
          await originalUse.assertLive();
          return true;
        },
        original.revisionId
      ) as Promise<boolean>;
    }
    const current = await this.admitted(capability);
    const guard = this.installations.withUseCommitGuard;
    if (
      !current ||
      !guard ||
      current.scope.owner.kind !== 'local-owner' ||
      current.scope.owner.id !== original.ownerId ||
      current.installation.id !== original.installationId ||
      current.installation.controlRevision < original.controlRevision
    )
      return false;
    if (
      onlyReprepared &&
      (current.plan.versionId !== original.versionId ||
        !(await this.installations.onlyReprepared?.(
          current.scope.owner,
          current.installation.id,
          original.controlRevision,
          current.installation.controlRevision
        )))
    )
      return false;
    const revision = await this.installations.getAdmittedRevision(
      current.scope.owner,
      original.installationId,
      current.scope,
      original.revisionId
    );
    if (!revision || revision.evidence.preparation?.controlRevision !== original.controlRevision)
      return false;
    const plan = await this.installations.getPlan(current.scope.owner, revision.planId);
    if (!plan || plan.versionId !== original.versionId) return false;
    if (['agenda.events.update', 'agenda.events.delete'].includes(capability)) {
      const version = await this.catalog.getVersion(
        current.scope.owner,
        plan.itemId,
        plan.versionId
      );
      if (this.definition.key !== 'agenda' || !version?.manifest.permissions.includes(capability))
        return false;
    }
    return guard.call(
      this.installations,
      current.installation,
      current.scope,
      async () => {
        await this.requireSupported(current.scope.owner, plan, current.scope.target, true);
        await current.assertLive();
        return true;
      },
      original.revisionId
    ) as Promise<boolean>;
  }
  async dispose() {
    if (!this.closed) this.lifetime.abort(new AppStoreError('app_store_host_unavailable'));
    this.poller.dispose();
    await this.flight;
  }
}

/** Historical agenda API retained; all consumers share the same preparation implementation. */
export class AppStoreAgendaHost extends AppStoreBuiltinHost {}
