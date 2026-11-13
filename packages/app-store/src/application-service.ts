import type { ApplicationConnectionAuthority } from './application-connections.js';
import {
  appConnectionBindingSchema,
  appHostTargetSchema,
  appKeySchema,
  appItemInputSchema,
  appOwnerSchema,
  appSessionSelectionSchema,
  type AppSessionSelection,
  type AppConnection,
  type AppContribution,
  type AppInstallationDetail,
  type AppConnectionBinding,
  type AppPackageUpload,
  type AppDetail,
  type AppItem,
  type AppOwner,
  type AppVersion,
  type AppVersionInput
} from '@keeco/contracts';
import type {
  AppHostTarget,
  AppComponent,
  AppInstallation,
  AppInstallRequest,
  AppInstallationControl,
  AppPreparedRevision
} from '@keeco/contracts';
import {
  ApplicationPreparationCoordinator,
  type ApplicationComponentDriver
} from './application-preparation.js';
import { ApplicationError, type AppCatalog } from './application-catalog.js';
import type { AppInstallations } from './application-installations.js';
import { parseAppPackage, decodeAppPackageUpload, type ParsedAppPackage } from './app-package.js';
import type { ArtifactService, ArtifactReferenceFact } from '@keeco/artifacts';
import type {
  StoredApplicationPackages,
  ApplicationPackageCipher
} from './application-packages.js';
import { validateApplicationConfiguration } from './application-configuration.js';
import { encodeBase64Text } from '@keeco/contracts/base64';
import { applicationCapabilityDeclaredForSession } from './application-capabilities.js';

/** Host maintenance outcomes, not a public installation state or an authorization. */
export interface ApplicationRecoveryResult {
  installationId: string;
  outcome: 'reconciled' | 'waiting' | 'failed' | 'skipped';
}

/** Uses only standard application records. Built-in definitions are supplied by
 * trusted host composition, never selected from request content or old catalogs. */
export class ApplicationService {
  private readonly shipped: readonly { source: ParsedAppPackage; upload: AppPackageUpload }[];
  private readonly initializations = new Map<string, Promise<AppDetail[]>>();
  private disposed = false;
  private readonly connectionAuthorities = new Map<string, ApplicationConnectionAuthority>();
  private readonly hosts = new Map<
    string,
    { target: AppHostTarget; runtime: ApplicationPreparationCoordinator }
  >();
  private heartbeatFlight: Promise<void> | undefined;
  private readonly recoveries = new Map<string, Promise<ApplicationRecoveryResult[]>>();

  constructor(
    readonly catalog: AppCatalog,
    shippedPackages: readonly AppPackageUpload[],
    private readonly installationStorage?: AppInstallations,
    private readonly packages?: StoredApplicationPackages
  ) {
    this.shipped = shippedPackages.map((entry) => {
      const upload = { files: entry.files.map((file) => ({ ...file })) };
      return { upload, source: parseAppPackage(decodeAppPackageUpload(upload)) };
    });
    if (
      new Set(this.shipped.map((entry) => entry.source.definition.key)).size !== this.shipped.length
    )
      throw new ApplicationError('app_invalid');
  }

  attachConnectionAuthority(
    service: string,
    adapter: string,
    authority: ApplicationConnectionAuthority
  ) {
    this.live();
    const key = `${appKeySchema.parse(service)}:${appKeySchema.parse(adapter)}`;
    if (this.connectionAuthorities.has(key)) throw new ApplicationError('app_conflict');
    this.connectionAuthorities.set(key, authority);
    return () => {
      if (this.connectionAuthorities.get(key) === authority) this.connectionAuthorities.delete(key);
    };
  }
  async connectionBindings(owner: AppOwner, installationId: string): Promise<AppConnection[]> {
    const actor = this.actor(owner);
    const installation = await this.installations.get(actor, installationId);
    if (!installation) throw new ApplicationError('app_not_found');
    const version = await this.catalog.getVersion(
      actor,
      installation.appId,
      installation.requestedVersionId
    );
    if (!version || version.revokedAt) throw new ApplicationError('app_revoked');
    const result: AppConnection[] = [];
    for (const binding of await this.installations.connections.list(actor, installationId)) {
      const requirement = version.definition.requirements.connections.find(
        (entry) => entry.key === binding.key && entry.adapter === binding.adapter
      );
      const key = `${binding.authority.service}:${binding.adapter}`;
      const authority = this.connectionAuthorities.get(key);
      let state: AppConnection['state'] = 'failed';
      if (requirement && authority) {
        try {
          const observation = await authority.inspect({
            installation: structuredClone(installation),
            version: structuredClone(version),
            requirement: structuredClone(requirement),
            binding: structuredClone(binding)
          });
          state = !observation
            ? 'revoked'
            : observation.state !== 'connected'
              ? observation.state
              : observation.revision !== binding.authority.revision
                ? 'expired'
                : 'connected';
          if (this.connectionAuthorities.get(key) !== authority) state = 'failed';
        } catch {
          state = 'failed';
        }
      }
      result.push({ ...binding, state });
    }
    this.live();
    if (
      (await this.installations.get(actor, installationId))?.controlRevision !==
      installation.controlRevision
    )
      throw new ApplicationError('app_conflict');
    return result;
  }
  async bindConnection(owner: AppOwner, installationId: string, input: AppConnectionBinding) {
    const actor = this.actor(owner);
    const command = appConnectionBindingSchema.parse(input);
    const installation = await this.installations.get(actor, installationId);
    if (!installation) throw new ApplicationError('app_not_found');
    if (installation.controlRevision !== command.expectedRevision)
      throw new ApplicationError('app_conflict');
    const version = await this.catalog.getVersion(
      actor,
      installation.appId,
      installation.requestedVersionId
    );
    if (!version || version.revokedAt) throw new ApplicationError('app_revoked');
    const requirement = version.definition.requirements.connections.find(
      (entry) => entry.key === command.key
    );
    if (!requirement) throw new ApplicationError('app_invalid');
    validateApplicationConfiguration(requirement.configurationSchema, command.configuration);
    const key = `${command.authority.service}:${requirement.adapter}`;
    const authority = this.connectionAuthorities.get(key);
    if (!authority) throw new ApplicationError('app_unavailable');
    const observation = await authority.inspect({
      installation: structuredClone(installation),
      version: structuredClone(version),
      requirement: structuredClone(requirement),
      binding: structuredClone(command)
    });
    this.live();
    if (this.connectionAuthorities.get(key) !== authority)
      throw new ApplicationError('app_unavailable');
    if (!observation) throw new ApplicationError('app_forbidden');
    const record = await this.installations.connections.bind(
      actor,
      installationId,
      command,
      observation
    );
    return this.hosts.has(this.hostKey(record.target))
      ? this.reconcileInstallation(actor, record.id)
      : record;
  }
  async unbindConnection(
    owner: AppOwner,
    installationId: string,
    key: string,
    expectedRevision: number
  ) {
    const actor = this.actor(owner);
    const record = await this.installations.connections.remove(
      actor,
      installationId,
      key,
      expectedRevision
    );
    return this.hosts.has(this.hostKey(record.target))
      ? this.reconcileInstallation(actor, record.id)
      : record;
  }

  async dispose() {
    this.disposed = true;
    await this.heartbeatFlight;
    const results = await Promise.allSettled(
      [...this.hosts.values()].map((host) => host.runtime.dispose())
    );
    await Promise.allSettled(this.recoveries.values());
    const failed = results.filter(
      (result): result is PromiseRejectedResult => result.status === 'rejected'
    );
    if (failed.length)
      throw new AggregateError(
        failed.map((result) => result.reason),
        'Application host shutdown failed'
      );
    this.hosts.clear();
    this.connectionAuthorities.clear();
  }
  private hostKey(target: AppHostTarget) {
    return `${target.kind}:${target.host}:${target.hostId}`;
  }
  attachHost(options: {
    target: AppHostTarget;
    driver(component: AppComponent): ApplicationComponentDriver | undefined;
    admit?(installation: AppInstallation, version: AppVersion): Promise<void>;
  }) {
    this.live();
    const key = this.hostKey(options.target);
    if (this.hosts.has(key)) throw new ApplicationError('app_conflict');
    const runtime = new ApplicationPreparationCoordinator({
      target: options.target,
      catalog: this.catalog,
      installations: this.installations,
      driver: options.driver,
      connections: async (installation) => {
        const bindings = await this.connectionBindings(installation.owner, installation.id);
        if (
          (await this.installations.get(installation.owner, installation.id))?.controlRevision !==
          installation.controlRevision
        )
          throw new ApplicationError('app_conflict');
        return bindings;
      },
      readPackage: (...args) => this.readVersionPackage(...args),
      admit: async (installation, version) => {
        this.live();
        const shipped = this.shipped.some(
          ({ source }) =>
            source.artifactDigest === version.artifactDigest &&
            source.definition.key === version.definition.key &&
            source.definition.kind === version.definition.kind
        );
        if (!shipped) {
          if (!options.admit) throw new ApplicationError('app_forbidden');
          await options.admit(installation, version);
        }
      }
    });
    this.hosts.set(key, { target: options.target, runtime });
  }
  heartbeat(): Promise<void> {
    this.live();
    if (this.heartbeatFlight) return this.heartbeatFlight;
    const work = Promise.all([...this.hosts.values()].map((host) => host.runtime.heartbeat()))
      .then(() => undefined)
      .finally(() => {
        this.heartbeatFlight = undefined;
      });
    this.heartbeatFlight = work;
    return work;
  }
  /** Resume this owner's installations on an explicitly attached host. An old
   * ready record never authorizes reuse of another runtime's revision or lease.
   * Configuration/authorization failures require an explicit user repair/retry. */
  recoverHost(owner: AppOwner, target: AppHostTarget): Promise<ApplicationRecoveryResult[]> {
    const actor = this.actor(owner);
    const host = appHostTargetSchema.parse(target);
    const hostKey = this.hostKey(host);
    if (!this.hosts.has(hostKey)) throw new ApplicationError('app_unavailable');
    const key = `${actor.kind}:${actor.id}:${hostKey}`;
    const current = this.recoveries.get(key);
    if (current) return current;
    const work = this.recoverInstallations(actor, hostKey).finally(() => {
      this.recoveries.delete(key);
    });
    this.recoveries.set(key, work);
    return work;
  }
  private async recoverInstallations(
    owner: AppOwner,
    hostKey: string
  ): Promise<ApplicationRecoveryResult[]> {
    const records = (await this.installations.list(owner)).filter(
      (record) => this.hostKey(record.target) === hostKey
    );
    // Separate installations do not share preparation ownership. A slow external
    // component must not delay recovery of local applications or block heartbeat.
    return Promise.all(
      records.map(async (record): Promise<ApplicationRecoveryResult> => {
        const result = (outcome: ApplicationRecoveryResult['outcome']) => ({
          installationId: record.id,
          outcome
        });
        if (
          record.desiredState === 'uninstalled' ||
          (record.desiredState === 'enabled' &&
            record.observedState === 'failed' &&
            record.failure?.code !== 'runtime-lost')
        )
          return result('skipped');
        try {
          const recovered = await this.reconcileInstallation(owner, record.id);
          return result(recovered.observedState === 'failed' ? 'failed' : 'reconciled');
        } catch (error) {
          // A previous live host retains its lease. A subsequent host pulse may
          // retry only after that lease expires; no force takeover or new grant.
          if (error instanceof ApplicationError && error.code === 'app_conflict')
            return result('waiting');
          if (error instanceof ApplicationError && error.code === 'app_not_found')
            return result('skipped');
          return result('failed');
        }
      })
    );
  }
  async reconcileInstallation(owner: AppOwner, installationId: string): Promise<AppInstallation> {
    const actor = this.actor(owner);
    const record = await this.installations.get(actor, installationId);
    if (!record) throw new ApplicationError('app_not_found');
    const host = this.hosts.get(this.hostKey(record.target));
    if (!host) throw new ApplicationError('app_unavailable');
    if (record.desiredState === 'enabled') {
      try {
        return await host.runtime.prepare(actor, installationId);
      } catch (error) {
        const current = await this.installations.get(actor, installationId);
        if (current?.observedState === 'failed') return current;
        throw error;
      }
    }
    await host.runtime.stop(actor, installationId);
    if (record.desiredState === 'uninstalling') {
      if (record.grantIds.length) throw new ApplicationError('app_unavailable');
      return this.installations.completeRemoval(actor, record.id, record.controlRevision);
    }
    return record;
  }
  async requestInstallation(owner: AppOwner, target: AppHostTarget, input: AppInstallRequest) {
    const record = await this.installations.request(this.actor(owner), target, input);
    return this.hosts.has(this.hostKey(target))
      ? this.reconcileInstallation(owner, record.id)
      : record;
  }
  async controlInstallation(owner: AppOwner, id: string, input: AppInstallationControl) {
    const record = await this.installations.control(this.actor(owner), id, input);
    return this.hosts.has(this.hostKey(record.target))
      ? this.reconcileInstallation(owner, id)
      : record;
  }
  async configureInstallation(owner: AppOwner, id: string, revision: number, input: unknown) {
    const record = await this.installations.configure(this.actor(owner), id, revision, input);
    return this.hosts.has(this.hostKey(record.target))
      ? this.reconcileInstallation(owner, id)
      : record;
  }
  async changeInstallationVersion(
    owner: AppOwner,
    id: string,
    revision: number,
    versionId: string,
    configuration: unknown
  ) {
    const record = await this.installations.changeVersion(
      this.actor(owner),
      id,
      revision,
      versionId,
      configuration
    );
    return this.hosts.has(this.hostKey(record.target))
      ? this.reconcileInstallation(owner, id)
      : record;
  }

  async installationVersions(owner: AppOwner, id: string) {
    const actor = this.actor(owner);
    const installation = await this.installations.get(actor, id);
    if (!installation) throw new ApplicationError('app_not_found');
    const app = await this.catalog.get(actor, installation.appId);
    const history = await this.installations.history(actor, id);
    const ids = new Set([
      installation.requestedVersionId,
      app?.publication.versionId,
      ...history.map((row) => row.requestedVersionId),
      ...(await this.installations.revisions(actor, id)).map((row) => row.versionId)
    ]);
    return (await this.catalog.listVersions(actor, installation.appId))
      .filter((version) => !version.revokedAt && ids.has(version.id))
      .map((version) => ({
        ...version,
        installationConfiguration:
          version.id === installation.requestedVersionId
            ? installation.configuration
            : history.find((row) => row.requestedVersionId === version.id)?.configuration
      }));
  }

  async permissionCapabilities(owner: AppOwner, id: string) {
    const actor = this.actor(owner);
    const revisions = await this.installations.revisions(actor, id);
    return revisions.flatMap((revision) =>
      revision.capabilities.filter((capability) => ['action', 'resource'].includes(capability.kind))
    );
  }

  async admitted(
    owner: AppOwner,
    key: string
  ): Promise<{ installation: AppInstallation; revision: AppPreparedRevision } | null> {
    const actor = this.actor(owner);
    const app = (await this.catalog.list(actor)).find(
      (item) => item.key === key && item.owner.kind === actor.kind && item.owner.id === actor.id
    );
    if (!app) return null;
    const records = (await this.installations.list(actor)).filter(
      (record) => record.appId === app.id && record.desiredState === 'enabled'
    );
    const ready: { installation: AppInstallation; revision: AppPreparedRevision }[] = [];
    for (const installation of records) {
      const admitted = await this.admittedInstallation(actor, installation.id);
      if (admitted) ready.push(admitted);
    }
    // Multi-instance applications require an explicit selection; never silently choose one.
    return ready.length === 1 ? ready[0]! : null;
  }
  /** Resolve the selected instance through its live host, without default selection. */
  async admittedInstallation(
    owner: AppOwner,
    installationId: string
  ): Promise<{ installation: AppInstallation; revision: AppPreparedRevision } | null> {
    const actor = this.actor(owner);
    const installation = await this.installations.get(actor, installationId);
    if (!installation || installation.desiredState !== 'enabled') return null;
    const revision = await this.hosts
      .get(this.hostKey(installation.target))
      ?.runtime.inspect(actor, installationId);
    return revision ? { installation, revision } : null;
  }
  async useCommitGuards(expected: {
    installation: AppInstallation;
    revision: AppPreparedRevision;
  }) {
    this.live();
    const { installation, revision } = structuredClone(expected);
    const runtime = this.hosts.get(this.hostKey(installation.target))?.runtime;
    if (
      !runtime ||
      (await runtime.inspect(installation.owner, installation.id))?.id !== revision.id
    )
      throw new ApplicationError('app_conflict');
    return this.installations.useCommitGuards(
      installation.owner,
      installation.id,
      runtime.runtimeId,
      revision.id,
      installation.controlRevision
    );
  }
  async withUseCommitGuard<T>(
    expected: { installation: AppInstallation; revision: AppPreparedRevision },
    work: () => Promise<T>
  ): Promise<T> {
    this.live();
    const { installation, revision } = structuredClone(expected);
    const runtime = this.hosts.get(this.hostKey(installation.target))?.runtime;
    if (
      !runtime ||
      (await runtime.inspect(installation.owner, installation.id))?.id !== revision.id
    )
      throw new ApplicationError('app_conflict');
    return this.installations.withUseCommitGuard(
      installation.owner,
      installation.id,
      runtime.runtimeId,
      revision.id,
      installation.controlRevision,
      async () => {
        this.live();
        const result = await work();
        this.live();
        if ((await runtime.inspect(installation.owner, installation.id))?.id !== revision.id)
          throw new ApplicationError('app_conflict');
        return result;
      }
    );
  }
  /** Public discovery contains capability descriptions only, never credentials
   * or the host's executable component bindings. Persisted ready is insufficient. */
  async capabilities(owner: AppOwner, installationId: string, usage: 'all' | 'session' = 'all') {
    const actor = this.actor(owner);
    const installation = await this.installations.get(actor, installationId);
    if (!installation) throw new ApplicationError('app_not_found');
    const revision = await this.hosts
      .get(this.hostKey(installation.target))
      ?.runtime.inspect(actor, installationId);
    if (!revision) return [];
    if (usage === 'all') return structuredClone(revision.capabilities);
    const version = await this.catalog.getVersion(actor, installation.appId, revision.versionId);
    if (!version || version.revokedAt) throw new ApplicationError('app_unavailable');
    return structuredClone(
      revision.capabilities.filter((capability) => {
        const binding = revision.bindings.find((entry) => entry.capabilityId === capability.id);
        return (
          binding &&
          applicationCapabilityDeclaredForSession(version.definition, capability, binding)
        );
      })
    );
  }

  /** Refresh an unsent draft using trusted history from the same installation.
   * Accepted tasks continue to use resolveCapability with their exact pins. */
  async refreshSessionSelection(
    owner: AppOwner,
    input: AppSessionSelection
  ): Promise<AppSessionSelection> {
    const actor = this.actor(owner);
    const selection = appSessionSelectionSchema.parse(input);
    const current = (await this.resolveCapabilities(actor, selection.installationId)).filter(
      (source) =>
        applicationCapabilityDeclaredForSession(
          source.version.definition,
          source.capability,
          source.binding
        ) &&
        (source.capability.kind === 'instruction' ||
          (['action', 'resource'].includes(source.capability.kind) &&
            source.capability.inputSchema))
    );
    if (!current.length) throw new ApplicationError('app_unavailable');
    const revision = current[0]!.revision;
    const previous =
      selection.revisionId === revision.id
        ? revision
        : (await this.installations.revisions(actor, selection.installationId)).find(
            (entry) => entry.id === selection.revisionId
          );
    if (!previous) throw new ApplicationError('app_not_found');
    const capabilityIds = selection.capabilityIds.map((id) => {
      const capability = previous.capabilities.find((entry) => entry.id === id);
      const binding = previous.bindings.find((entry) => entry.capabilityId === id);
      if (!capability || !binding) throw new ApplicationError('app_not_found');
      const matches = current.filter(
        (source) =>
          source.capability.key === capability.key &&
          source.capability.kind === capability.kind &&
          source.binding.componentKey === binding.componentKey &&
          source.binding.exportName === binding.exportName
      );
      if (matches.length !== 1) throw new ApplicationError('app_unavailable');
      return matches[0]!.capability.id;
    });
    return appSessionSelectionSchema.parse({
      installationId: selection.installationId,
      revisionId: revision.id,
      capabilityIds
    });
  }

  /** Resolve an explicit installation/capability selection; never choose another
   * instance or move an accepted task to the newest prepared revision. */
  async resolveCapability(
    owner: AppOwner,
    installationId: string,
    revisionId: string,
    capabilityId: string
  ) {
    const sources = await this.resolveCapabilities(owner, installationId);
    return (
      sources.find(
        (source) => source.revision.id === revisionId && source.capability.id === capabilityId
      ) ?? null
    );
  }

  /** One live revision snapshot for registry synchronization, never a persisted-ready shortcut. */
  async resolveCapabilities(owner: AppOwner, installationId: string) {
    const actor = this.actor(owner);
    const admitted = await this.admittedInstallation(actor, installationId);
    if (!admitted) return [];
    const { installation, revision } = admitted;
    const version = await this.catalog.getVersion(actor, installation.appId, revision.versionId);
    if (!version || version.revokedAt) return [];
    return revision.capabilities.flatMap((capability) => {
      const binding = revision.bindings.find((entry) => entry.capabilityId === capability.id);
      return binding &&
        !['unavailable', 'connection-required'].includes(capability.availability.state)
        ? [{ installation, revision, capability, binding, version }]
        : [];
    });
  }

  async admittedCapability(owner: AppOwner, key: string, operation: string, exportName?: string) {
    const admitted = await this.admitted(owner, key);
    return this.admittedOperation(owner, key, admitted, operation, exportName);
  }
  async admittedInstallationCapability(
    owner: AppOwner,
    installationId: string,
    key: string,
    operation: string,
    exportName?: string
  ) {
    const admitted = await this.admittedInstallation(owner, installationId);
    return this.admittedOperation(owner, key, admitted, operation, exportName);
  }
  private async admittedOperation(
    owner: AppOwner,
    key: string,
    admitted: { installation: AppInstallation; revision: AppPreparedRevision } | null,
    operation: string,
    exportName?: string
  ) {
    if (!admitted) return null;
    const version = await this.catalog.getVersion(
      owner,
      admitted.installation.appId,
      admitted.revision.versionId
    );
    if (!version || version.revokedAt || version.definition.key !== key) return null;
    const permissions = new Set(
      version.definition.permissions
        .filter((permission) => permission.operation === operation)
        .map((permission) => permission.key)
    );
    const capability = version.definition.capabilities.find(
      (declaration) =>
        declaration.kind !== 'discovery' &&
        (exportName === undefined || declaration.implementation.export === exportName) &&
        declaration.permissionKeys.some((key) => permissions.has(key)) &&
        admitted.revision.capabilities.some(
          (resolved) =>
            resolved.key === declaration.key &&
            resolved.availability.state !== 'unavailable' &&
            resolved.availability.state !== 'connection-required'
        )
    );
    if (!capability || capability.kind === 'discovery') return null;
    const resolved = admitted.revision.capabilities.find((entry) => entry.key === capability.key)!;
    const binding = admitted.revision.bindings.find((entry) => entry.capabilityId === resolved.id);
    if (
      !binding ||
      binding.componentKey !== capability.implementation.component ||
      binding.exportName !== capability.implementation.export ||
      resolved.availability.state === 'unavailable' ||
      resolved.availability.state === 'connection-required'
    )
      return null;
    return admitted;
  }
  attachArtifacts(artifacts: ArtifactService, cipher: ApplicationPackageCipher) {
    this.live();
    if (!this.packages) throw new ApplicationError('app_unavailable');
    this.packages.attach(artifacts, cipher);
  }
  retained(fact: ArtifactReferenceFact): Promise<boolean> {
    return this.packages?.retained(fact) ?? Promise.resolve(false);
  }
  get installations(): AppInstallations {
    this.live();
    if (!this.installationStorage) throw new ApplicationError('app_unavailable');
    return this.installationStorage;
  }
  private live() {
    if (this.disposed) throw new ApplicationError('app_unavailable');
  }
  private actor(owner: AppOwner) {
    this.live();
    return appOwnerSchema.parse(owner);
  }

  async browse(
    owner: AppOwner,
    query: {
      search?: string | undefined;
      tag?: string | undefined;
      category?: string | undefined;
    } = {}
  ): Promise<AppDetail[]> {
    const actor = this.actor(owner);
    const result: AppDetail[] = [];
    const search = query.search?.trim().toLocaleLowerCase();
    for (const app of await this.catalog.list(actor)) {
      if (!app.publication.versionId) continue;
      const version = await this.catalog.getVersion(actor, app.id, app.publication.versionId);
      if (!version || version.revokedAt) continue;
      const meta = version.definition.meta;
      if (query.tag && !meta.tags.includes(query.tag)) continue;
      if (query.category && !meta.categories.includes(query.category)) continue;
      if (
        search &&
        ![
          meta.name,
          meta.summary,
          ...meta.tags,
          ...version.definition.capabilities.map((entry) =>
            entry.kind === 'discovery' ? entry.key : entry.title
          )
        ]
          .join(' ')
          .toLocaleLowerCase()
          .includes(search)
      )
        continue;
      result.push({ app, version });
    }
    return result;
  }

  async detail(owner: AppOwner, appId: string): Promise<AppDetail> {
    const actor = this.actor(owner);
    const app = await this.catalog.get(actor, appId);
    if (!app?.publication.versionId) throw new ApplicationError('app_not_found');
    const version = await this.catalog.getVersion(actor, app.id, app.publication.versionId);
    if (!version || version.revokedAt) throw new ApplicationError('app_not_found');
    return { app, version };
  }

  /** Authoring inventory includes unpublished versions; foreign/public catalogs are excluded. */
  async contributions(owner: AppOwner): Promise<AppContribution[]> {
    const actor = this.actor(owner);
    const result: AppContribution[] = [];
    for (const app of await this.catalog.list(actor)) {
      if (
        app.owner.kind !== actor.kind ||
        app.owner.id !== actor.id ||
        app.kind === 'builtin' ||
        app.kind === 'os' ||
        app.key.startsWith('keeco.')
      )
        continue;
      result.push({ app, versions: await this.catalog.listVersions(actor, app.id) });
    }
    return result;
  }

  async installationDetail(owner: AppOwner, id: string): Promise<AppInstallationDetail> {
    const actor = this.actor(owner);
    const installation = await this.installations.get(actor, id);
    if (!installation) throw new ApplicationError('app_not_found');
    const app = await this.catalog.get(actor, installation.appId);
    const version =
      app && (await this.catalog.getVersion(actor, app.id, installation.requestedVersionId));
    if (!app || !version) throw new ApplicationError('app_not_found');
    return { app, version, installation };
  }

  /** Explicit host initialization. It creates catalog data only, never grants,
   * installations, connections, processes, or resource access. */
  async initialize(owner: AppOwner): Promise<AppDetail[]> {
    const actor = this.actor(owner);
    const key = `${actor.kind}:${actor.id}`;
    const current = this.initializations.get(key);
    if (current) return current;
    const work = this.initializeOwner(actor);
    this.initializations.set(key, work);
    try {
      return await work;
    } finally {
      if (this.initializations.get(key) === work) this.initializations.delete(key);
    }
  }

  private async initializeOwner(owner: AppOwner): Promise<AppDetail[]> {
    const existing = (await this.catalog.list(owner)).filter(
      (app) => app.owner.kind === owner.kind && app.owner.id === owner.id
    );
    for (const { source, upload } of this.shipped) {
      const definition = source.definition;
      this.live();
      let app = existing.find((entry) => entry.key === definition.key);
      if (!app) {
        try {
          app = await this.catalog.create(owner, {
            key: definition.key,
            kind: definition.kind,
            meta: definition.meta,
            visibility: 'owner'
          });
        } catch (error) {
          if (!(error instanceof ApplicationError) || error.code !== 'app_conflict') throw error;
          app = (await this.catalog.list(owner)).find(
            (entry) =>
              entry.key === definition.key &&
              entry.owner.kind === owner.kind &&
              entry.owner.id === owner.id
          );
          if (!app) throw error;
        }
        existing.push(app);
      }
      if (app.kind !== definition.kind) throw new ApplicationError('app_conflict');
      // A publication control decision survives repeated initialization.
      if (app.publication.revision > 0) continue;
      const version = await this.catalog.appendVersion(
        owner,
        app.id,
        await this.packageVersion(owner, upload)
      );
      this.live();
      try {
        await this.catalog.publish(owner, app.id, version.id, 0);
      } catch (error) {
        if (!(error instanceof ApplicationError) || error.code !== 'app_conflict') throw error;
        const current = await this.catalog.get(owner, app.id);
        if (!current || current.publication.revision === 0) throw error;
      }
    }
    return this.browse(owner);
  }

  private async packageVersion(owner: AppOwner, input: AppPackageUpload): Promise<AppVersionInput> {
    const parsed = parseAppPackage(decodeAppPackageUpload(input));
    if (parsed.files.some((file) => file.path !== 'app.yaml'))
      if (this.packages) await this.packages.retain(owner, input);
      else throw new ApplicationError('app_unavailable');
    this.live();
    return {
      definition: parsed.definition,
      appYaml: parsed.appYaml,
      artifactDigest: parsed.artifactDigest
    };
  }

  async create(
    owner: AppOwner,
    input: AppPackageUpload,
    visibility: 'owner' | 'public'
  ): Promise<{ app: AppItem; version: AppVersion }> {
    const actor = this.actor(owner),
      definition = parseAppPackage(decodeAppPackageUpload(input)).definition;
    const data = appItemInputSchema.parse({
      key: definition.key,
      kind: definition.kind,
      meta: definition.meta,
      visibility
    });
    if (data.kind === 'builtin' || data.kind === 'os' || data.key.startsWith('keeco.'))
      throw new ApplicationError('app_forbidden');
    const source = await this.packageVersion(actor, input);
    const app = await this.catalog.create(actor, data);
    const version = await this.catalog.appendVersion(actor, app.id, source);
    return { app, version };
  }

  /** Retain an imported personal package without requiring an authoring workflow.
   * Retrying identical bytes reuses the release; changing an existing version is rejected.
   * Admission, installation and connection authorization remain separate operations. */
  async importPersonalPackage(owner: AppOwner, input: AppPackageUpload) {
    const actor = this.actor(owner);
    const parsed = parseAppPackage(decodeAppPackageUpload(input));
    const definition = parsed.definition;
    if (definition.kind !== 'external' || definition.key.startsWith('keeco.'))
      throw new ApplicationError('app_forbidden');
    const find = async () =>
      (await this.catalog.list(actor)).find(
        (item) =>
          item.key === definition.key &&
          item.owner.kind === actor.kind &&
          item.owner.id === actor.id
      );
    let app = await find();
    if (!app) {
      // Retain bytes first, so failed storage does not leave an empty catalog record.
      await this.packageVersion(actor, input);
      try {
        app = await this.catalog.create(actor, {
          key: definition.key,
          kind: definition.kind,
          meta: definition.meta,
          visibility: 'owner'
        });
      } catch (error) {
        if (!(error instanceof ApplicationError) || error.code !== 'app_conflict') throw error;
        app = await find();
        if (!app) throw error;
      }
    }
    if (app.visibility !== 'owner' || app.kind !== definition.kind)
      throw new ApplicationError('app_conflict');
    const version = await this.appendVersion(actor, app.id, input);
    if (version.revokedAt) throw new ApplicationError('app_revoked');
    return { app, version };
  }

  async appendVersion(
    owner: AppOwner,
    appId: string,
    input: AppPackageUpload
  ): Promise<AppVersion> {
    const actor = this.actor(owner);
    const app = await this.catalog.get(actor, appId);
    if (!app || app.owner.kind !== actor.kind || app.owner.id !== actor.id)
      throw new ApplicationError('app_not_found');
    if (app.kind === 'builtin' || app.kind === 'os' || app.key.startsWith('keeco.'))
      throw new ApplicationError('app_forbidden');
    const parsed = parseAppPackage(decodeAppPackageUpload(input));
    if (parsed.definition.key !== app.key || parsed.definition.kind !== app.kind)
      throw new ApplicationError('app_invalid');
    return this.catalog.appendVersion(actor, appId, await this.packageVersion(actor, input));
  }

  /** Host-only byte access after catalog visibility/revocation checks; never executes content. */
  async readVersionPackage(
    owner: AppOwner,
    appId: string,
    versionId: string
  ): Promise<AppPackageUpload> {
    const actor = this.actor(owner);
    const app = await this.catalog.get(actor, appId);
    const version = app && (await this.catalog.getVersion(actor, appId, versionId));
    if (!app || !version) throw new ApplicationError('app_not_found');
    if (version.revokedAt) throw new ApplicationError('app_revoked');
    // A manifest-only package is already stored byte-for-byte in its immutable version.
    const manifest: AppPackageUpload = {
      files: [
        { path: 'app.yaml', base64: encodeBase64Text(new TextEncoder().encode(version.appYaml)) }
      ]
    };
    // File-bearing manifests may reference absent entries, so only use this shortcut
    // for a declared package digest that exactly matches the stored manifest alone.
    let manifestOnly = false;
    try {
      manifestOnly =
        parseAppPackage(decodeAppPackageUpload(manifest)).artifactDigest === version.artifactDigest;
    } catch {
      /* Component files are retained by the artifact owner. */
    }
    const result = manifestOnly
      ? manifest
      : await this.packages?.read(app.owner, version.artifactDigest);
    if (!result) throw new ApplicationError('app_unavailable');
    this.live();
    const current = await this.catalog.getVersion(actor, appId, versionId);
    if (!current || current.revokedAt) throw new ApplicationError('app_revoked');
    return result;
  }
}
