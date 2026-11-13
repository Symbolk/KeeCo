import { newEntityId } from '@keeco/ids';
import { discoveredApplicationCapabilityKey } from './application-capabilities.js';
import {
  appPreparedRevisionSchema,
  type AppConnection,
  type AppComponent,
  type AppHostTarget,
  type AppInstallation,
  type AppOwner,
  type AppVersion,
  type AppPackageUpload,
  type AppPreparedRevision,
  type ResolvedAppCapability,
  type AppInstallationFailure
} from '@keeco/contracts';
import { ApplicationError, type AppCatalog } from './application-catalog.js';
import type { AppInstallations, AppPreparationLease } from './application-installations.js';
import { decodeAppPackageUpload, parseAppPackage, type AppPackageFile } from './app-package.js';

export interface ApplicationComponentExport {
  name: string;
  kind: 'action' | 'resource' | 'instruction' | 'view';
  title: string;
  description: string;
  inputSchema?: ResolvedAppCapability['inputSchema'];
  outputSchema?: ResolvedAppCapability['outputSchema'];
  availability: ResolvedAppCapability['availability'];
}
/** The driver borrows existing domain services. This is not an executor or a grant. */
export interface ApplicationComponentHandle {
  exports: readonly ApplicationComponentExport[];
  verify(): Promise<void>;
  dispose(): Promise<void>;
}
export interface ApplicationComponentDriver {
  prepare(context: {
    installation: AppInstallation;
    lease: AppPreparationLease;
    version: AppVersion;
    component: AppComponent;
    connections: readonly AppConnection[];
    files: readonly AppPackageFile[];
    signal: AbortSignal;
  }): Promise<ApplicationComponentHandle>;
}
export class ApplicationPreparationError extends Error {
  constructor(readonly failure: AppInstallationFailure) {
    super(failure.message);
  }
}
type Mounted = {
  owner: AppOwner;
  installationId: string;
  lease: AppPreparationLease;
  stop: AbortController;
  handles: Map<string, ApplicationComponentHandle>;
  verifyConnections(): Promise<void>;
};

/** Host-owned lifecycle. Call heartbeat from the existing host scheduler and await dispose
 * from the Cordis scope. It has no public endpoint, protocol client or implicit authorization. */
export class ApplicationPreparationCoordinator {
  readonly runtimeId = newEntityId();
  private closed = false;
  private readonly live = new Map<string, Mounted>();
  private readonly flights = new Map<string, Promise<AppInstallation>>();
  constructor(
    private readonly options: {
      target: AppHostTarget;
      catalog: AppCatalog;
      installations: AppInstallations;
      readPackage(owner: AppOwner, appId: string, versionId: string): Promise<AppPackageUpload>;
      /** Source admission must consult host provenance or current publication scan evidence. */
      admit(installation: AppInstallation, version: AppVersion): Promise<void>;
      driver(component: AppComponent): ApplicationComponentDriver | undefined;
      connections?(installation: AppInstallation): Promise<AppConnection[]>;
    }
  ) {}

  prepare(owner: AppOwner, installationId: string): Promise<AppInstallation> {
    if (this.closed) return Promise.reject(new ApplicationError('app_unavailable'));
    const key = `${owner.kind}:${owner.id}:${installationId}`;
    const previous = this.flights.get(key);
    if (previous) return previous;
    const work = this.load(owner, installationId).finally(() => this.flights.delete(key));
    this.flights.set(key, work);
    return work;
  }
  async inspect(owner: AppOwner, installationId: string): Promise<AppPreparedRevision | null> {
    if (this.closed) return null;
    const revision = await this.options.installations.effectiveRevision(
      owner,
      installationId,
      this.runtimeId
    );
    const mounted = this.live.get(installationId);
    if (!revision || !mounted || mounted.stop.signal.aborted) return null;
    await mounted.verifyConnections();
    for (const handle of mounted.handles.values()) await handle.verify();
    const current = await this.options.installations.effectiveRevision(
      owner,
      installationId,
      this.runtimeId
    );
    return current?.id === revision.id ? current : null;
  }
  async stop(owner: AppOwner, installationId: string): Promise<void> {
    if (!(await this.options.installations.get(owner, installationId)))
      throw new ApplicationError('app_not_found');
    const mounted = this.live.get(installationId);
    mounted?.stop.abort(new ApplicationError('app_unavailable'));
    const flight = this.flights.get(`${owner.kind}:${owner.id}:${installationId}`);
    if (flight) await flight.catch(() => undefined);
    const remaining = this.live.get(installationId);
    if (remaining) await this.release(remaining);
  }
  private async load(owner: AppOwner, installationId: string): Promise<AppInstallation> {
    const requested = await this.options.installations.get(owner, installationId);
    if (!requested) throw new ApplicationError('app_not_found');
    const existing = this.live.get(installationId);
    if (existing) {
      // Reuse only a currently owned revision; an old persistent ready flag is insufficient.
      const current = await this.options.installations.effectiveRevision(
        owner,
        installationId,
        this.runtimeId
      );
      if (current) {
        try {
          await existing.verifyConnections();
          for (const handle of existing.handles.values()) await handle.verify();
          existing.lease = await this.options.installations.renewPreparation(owner, existing.lease);
          return (await this.options.installations.get(owner, installationId))!;
        } catch (error) {
          try {
            await this.options.installations.failPreparation(
              owner,
              existing.lease,
              error instanceof ApplicationPreparationError
                ? error.failure
                : {
                    code: 'runtime-lost',
                    message: '宿主组件已不可用，请重新加载应用。'
                  }
            );
          } finally {
            await this.release(existing);
          }
          throw error;
        }
      }
      await this.release(existing);
    }
    const claimed = await this.options.installations.beginPreparation(
      owner,
      installationId,
      this.options.target,
      this.runtimeId,
      requested.controlRevision
    );
    const mounted: Mounted = {
      owner,
      installationId,
      lease: claimed.lease,
      stop: new AbortController(),
      handles: new Map(),
      verifyConnections: async () => {}
    };
    this.live.set(installationId, mounted);
    const timeout = setTimeout(
      () => mounted.stop.abort(new ApplicationError('app_unavailable')),
      30000
    );
    try {
      if (this.closed) mounted.stop.abort(new ApplicationError('app_unavailable'));
      const version = await this.options.catalog.getVersion(
        owner,
        requested.appId,
        requested.requestedVersionId
      );
      if (!version || version.revokedAt) throw new ApplicationError('app_revoked');
      await this.options.admit(claimed.installation, version);
      if (version.definition.dependencies.length)
        throw new ApplicationPreparationError({
          code: 'component-unavailable',
          message: '应用依赖尚未完成装配，暂时无法加载。'
        });
      mounted.stop.signal.throwIfAborted();
      const files = decodeAppPackageUpload(
        await this.options.readPackage(owner, requested.appId, version.id)
      );
      if (parseAppPackage(files).artifactDigest !== version.artifactDigest)
        throw new ApplicationPreparationError({
          code: 'package-unavailable',
          message: '应用文件与已发布版本不一致。'
        });
      const readConnections = async () => {
        const connections =
          (await this.options.connections?.(structuredClone(claimed.installation))) ?? [];
        if (
          connections.length !== claimed.installation.connectionIds.length ||
          new Set(connections.map((binding) => binding.key)).size !== connections.length ||
          connections.some(
            (binding) =>
              binding.installationId !== claimed.installation.id ||
              !claimed.installation.connectionIds.includes(binding.id)
          )
        )
          throw new ApplicationError('app_invalid');
        for (const requirement of version.definition.requirements.connections) {
          const binding = connections.find(
            (entry) => entry.key === requirement.key && entry.adapter === requirement.adapter
          );
          if (requirement.required && binding?.state !== 'connected')
            throw new ApplicationPreparationError({
              code: 'connection-required',
              message: '请完成应用所需的连接后重试。'
            });
        }
        return connections;
      };
      const connections = await readConnections();
      // An unbound optional connection contributes no exports. A bound but broken
      // connection still goes through its driver and must fail verification.
      const inactive = new Set(
        version.definition.components
          .filter(
            (component) =>
              component.driver === 'mcp' &&
              version.definition.requirements.connections.some(
                (requirement) => requirement.key === component.connection && !requirement.required
              ) &&
              !connections.some((binding) => binding.key === component.connection)
          )
          .map((component) => component.key)
      );
      const connectionSnapshot = JSON.stringify(connections);
      mounted.verifyConnections = async () => {
        if (JSON.stringify(await readConnections()) !== connectionSnapshot)
          throw new ApplicationPreparationError({
            code: 'connection-required',
            message: '应用连接已变更，请重新加载。'
          });
      };
      // Resolve all drivers before loading any component. A missing driver must not partially activate a package.
      const drivers = version.definition.components
        .filter((component) => !inactive.has(component.key))
        .map((component) => {
          const driver = this.options.driver(component);
          if (!driver)
            throw new ApplicationPreparationError({
              code: 'component-unavailable',
              message: `当前宿主未提供 ${component.driver} 组件支持。`
            });
          return { component, driver };
        });
      for (const { component, driver } of drivers) {
        mounted.stop.signal.throwIfAborted();
        const handle = await driver.prepare({
          installation: claimed.installation,
          lease: structuredClone(mounted.lease),
          version,
          component,
          connections: structuredClone(connections),
          files,
          signal: mounted.stop.signal
        });
        mounted.handles.set(component.key, handle);
        mounted.stop.signal.throwIfAborted();
        await handle.verify();
      }
      const revision = this.resolve(claimed.installation, version, mounted.handles, inactive);
      mounted.stop.signal.throwIfAborted();
      // Admission and live exports must still hold at commit, after asynchronous preparation.
      await this.options.admit(claimed.installation, version);
      await mounted.verifyConnections();
      for (const handle of mounted.handles.values()) await handle.verify();
      mounted.stop.signal.throwIfAborted();
      return await this.options.installations.commitPreparation(owner, mounted.lease, revision);
    } catch (error) {
      const failure: AppInstallationFailure =
        error instanceof ApplicationPreparationError
          ? error.failure
          : {
              code: 'preparation-failed',
              message: '应用组件未能完成加载，请检查连接和宿主状态后重试。'
            };
      // Removing authority precedes cleanup, but cleanup must finish before reporting release.
      try {
        await this.options.installations.failPreparation(owner, mounted.lease, failure);
      } catch (failureError) {
        if (!(failureError instanceof ApplicationError) || failureError.code !== 'app_conflict')
          throw failureError;
      } finally {
        await this.release(mounted);
      }
      throw error;
    } finally {
      clearTimeout(timeout);
    }
  }

  private resolve(
    installation: AppInstallation,
    version: AppVersion,
    handles: Map<string, ApplicationComponentHandle>,
    inactive: ReadonlySet<string> = new Set()
  ): AppPreparedRevision {
    const id = newEntityId();
    const capabilities: AppPreparedRevision['capabilities'] = [];
    const bindings: AppPreparedRevision['bindings'] = [];
    const exports = new Map<string, Map<string, ApplicationComponentExport>>();
    for (const [key, handle] of handles) {
      if (
        handle.exports.length > 1000 ||
        handle.exports.some((entry) => !entry.name || entry.name.length > 512) ||
        new Set(handle.exports.map((entry) => entry.name)).size !== handle.exports.length
      )
        throw new ApplicationError('app_invalid');
      exports.set(key, new Map(handle.exports.map((entry) => [entry.name, entry])));
    }
    const add = (
      key: string,
      componentKey: string,
      entry: ApplicationComponentExport,
      title = entry.title,
      description = entry.description
    ) => {
      if (entry.kind === 'view') throw new ApplicationError('app_invalid');
      const capabilityId = newEntityId();
      capabilities.push({
        id: capabilityId,
        appId: installation.appId,
        versionId: version.id,
        installationId: installation.id,
        installationRevisionId: id,
        controlRevision: installation.controlRevision,
        key,
        kind: entry.kind,
        title,
        description,
        ...(entry.inputSchema ? { inputSchema: entry.inputSchema } : {}),
        ...(entry.outputSchema ? { outputSchema: entry.outputSchema } : {}),
        availability: entry.availability
      });
      bindings.push({
        capabilityId,
        installationId: installation.id,
        installationRevisionId: id,
        componentKey,
        exportName: entry.name
      });
    };
    for (const declaration of version.definition.capabilities) {
      if (declaration.kind === 'discovery') {
        if (inactive.has(declaration.component)) continue;
        const available = exports.get(declaration.component)!;
        const names =
          declaration.exports.mode === 'allowlist'
            ? declaration.exports.names
            : [...available.values()]
                .filter((entry) => entry.kind !== 'view')
                .map((entry) => entry.name);
        for (const name of names) {
          const entry = available.get(name);
          if (!entry)
            throw new ApplicationPreparationError({
              code: 'component-unavailable',
              message: `组件未提供声明的能力：${name}`
            });
          add(
            discoveredApplicationCapabilityKey(declaration.key, name),
            declaration.component,
            entry
          );
        }
      } else {
        const entry = exports
          .get(declaration.implementation.component)
          ?.get(declaration.implementation.export);
        if (!entry || entry.kind !== declaration.kind)
          throw new ApplicationPreparationError({
            code: 'component-unavailable',
            message: `组件未提供声明的能力：${declaration.title}`
          });
        add(
          declaration.key,
          declaration.implementation.component,
          entry,
          declaration.title,
          declaration.description
        );
      }
    }
    for (const entry of version.definition.entrypoints)
      if (
        entry.action === 'open' &&
        exports.get(entry.view.component)?.get(entry.view.export)?.kind !== 'view'
      )
        throw new ApplicationPreparationError({
          code: 'component-unavailable',
          message: '应用打开入口尚未就绪。'
        });
    return appPreparedRevisionSchema.parse({
      id,
      installationId: installation.id,
      versionId: version.id,
      controlRevision: installation.controlRevision,
      capabilities,
      bindings,
      createdAt: new Date().toISOString()
    });
  }

  /** Rechecks the borrowed service and lease; a failed check removes readiness and releases it. */
  async heartbeat(): Promise<void> {
    for (const mounted of [...this.live.values()]) {
      try {
        mounted.stop.signal.throwIfAborted();
        await mounted.verifyConnections();
        for (const handle of mounted.handles.values()) await handle.verify();
        mounted.lease = await this.options.installations.renewPreparation(
          mounted.owner,
          mounted.lease
        );
      } catch (error) {
        try {
          await this.options.installations.failPreparation(
            mounted.owner,
            mounted.lease,
            error instanceof ApplicationPreparationError
              ? error.failure
              : {
                  code: 'runtime-lost',
                  message: '宿主组件已不可用，请重新加载应用。'
                }
          );
        } catch (error) {
          if (!(error instanceof ApplicationError) || error.code !== 'app_conflict') throw error;
        } finally {
          await this.release(mounted);
        }
      }
    }
  }
  private async release(mounted: Mounted) {
    mounted.stop.abort(new ApplicationError('app_unavailable'));
    // Keep failed disposal handles so a later cleanup can retry; never silently lose ownership.
    const errors: unknown[] = [];
    for (const [key, handle] of [...mounted.handles].reverse()) {
      try {
        await handle.dispose();
        mounted.handles.delete(key);
      } catch (error) {
        errors.push(error);
      }
    }
    if (!errors.length && this.live.get(mounted.installationId) === mounted)
      this.live.delete(mounted.installationId);
    if (errors.length) throw new AggregateError(errors, 'Application component cleanup failed');
  }
  async dispose(): Promise<void> {
    this.closed = true;
    for (const mounted of this.live.values())
      mounted.stop.abort(new ApplicationError('app_unavailable'));
    await Promise.allSettled(this.flights.values());
    for (const mounted of [...this.live.values()]) {
      try {
        await this.options.installations.failPreparation(mounted.owner, mounted.lease, {
          code: 'runtime-lost',
          message: '宿主已停止，等待重新加载。'
        });
      } catch (error) {
        if (!(error instanceof ApplicationError) || error.code !== 'app_conflict') throw error;
      } finally {
        await this.release(mounted);
      }
    }
  }
}
