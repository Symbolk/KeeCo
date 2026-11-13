import { ApplicationError, type ApplicationService } from '@keeco/app-store';
import { AsyncLocalStorage } from 'node:async_hooks';
import type { StandardActor } from '@keeco/plugin-platform';
import type { SqliteDatabase } from '@keeco/storage';
import { executionValueDigest, type BoundTool } from '@keeco/agent-runtime';
import { dataChatCapabilities, type DataChatTool } from '@keeco/plugins/builtin/data';
import type {
  DataApplicationBinding,
  DataApplicationPort
} from './local-data-application-binding.js';

type LocalOwner = { ownerId: string; deviceId: string; userId: string; tenantId: string };
interface DataLifetime {
  readonly active: boolean;
  onDispose(callback: () => void): () => void;
}
type Use = {
  active: boolean;
  key: string;
  owner: LocalOwner;
  parent: Use | undefined;
  lifetime: DataLifetime;
};

/** Data namespaces belong to an exact standard installation. No legacy scope adoption. */
export class LocalDataApplicationAuthority implements DataApplicationPort {
  private readonly uses = new AsyncLocalStorage<Use>();
  constructor(
    private readonly options: {
      applications: ApplicationService;
      database: SqliteDatabase;
      currentOwner(): Promise<LocalOwner | null>;
      /** Original Cordis/service lifetime; never an authorization result. */
      lifetime(): DataLifetime;
    }
  ) {}

  private key(actor: StandardActor, binding: DataApplicationBinding) {
    return JSON.stringify([
      actor.tenantId,
      actor.subjectKind,
      actor.subjectId,
      binding.installationId,
      binding.appId,
      binding.versionId,
      binding.revisionId,
      binding.controlRevision,
      binding.artifactDigest
    ]);
  }
  private use() {
    const lifetime = this.options.lifetime();
    if (!lifetime.active) throw new ApplicationError('app_unavailable');
    const scope = this.uses.getStore();
    for (let current = scope; current; current = current.parent)
      if (!current.active || current.lifetime !== lifetime)
        throw new ApplicationError('app_unavailable');
    return scope;
  }

  private async current(actor: StandardActor, installationId?: string) {
    this.use();
    const owner = await this.options.currentOwner();
    if (
      !owner ||
      actor.subjectKind !== 'user' ||
      actor.subjectId !== owner.userId ||
      actor.tenantId !== owner.tenantId
    )
      throw new ApplicationError('app_forbidden');
    const principal = { kind: 'local-owner' as const, id: owner.ownerId };
    const admitted =
      installationId !== undefined
        ? await this.options.applications.admittedInstallation(principal, installationId)
        : await this.options.applications.admitted(principal, 'keeco.data');
    if (!admitted) return null;
    if (
      admitted.installation.target.kind !== 'local-device' ||
      admitted.installation.target.hostId !== owner.deviceId
    )
      throw new ApplicationError('app_forbidden');
    const version = await this.options.applications.catalog.getVersion(
      principal,
      admitted.installation.appId,
      admitted.revision.versionId
    );
    if (!version || version.revokedAt || version.definition.key !== 'keeco.data')
      throw new ApplicationError('app_revoked');
    const binding: DataApplicationBinding = {
      installationId: admitted.installation.id,
      appId: admitted.installation.appId,
      versionId: version.id,
      revisionId: admitted.revision.id,
      controlRevision: admitted.installation.controlRevision,
      artifactDigest: version.artifactDigest
    };
    return { admitted, binding, owner };
  }

  async resolve(
    actor: StandardActor,
    installationId?: string
  ): Promise<DataApplicationBinding | null> {
    return (await this.current(actor, installationId))?.binding ?? null;
  }

  async resolveInvocation(actor: StandardActor, input: BoundTool) {
    const tool = structuredClone(input);
    const reference = tool.application;
    if (
      !reference ||
      reference.kind !== 'invocation' ||
      tool.capability !== `app.${reference.capabilityId}` ||
      tool.capabilityVersion !== '1' ||
      tool.plugin ||
      tool.connector ||
      tool.workflow ||
      tool.operations.length !== 1
    )
      throw new Error('data_application_invocation_invalid');
    const owner = await this.options.currentOwner();
    if (
      !owner ||
      actor.subjectKind !== 'user' ||
      actor.subjectId !== owner.userId ||
      actor.tenantId !== owner.tenantId
    )
      throw new ApplicationError('app_forbidden');
    const principal = { kind: 'local-owner' as const, id: owner.ownerId };
    const installation = await this.options.applications.installations.get(
      principal,
      reference.installationId
    );
    const version = installation
      ? await this.options.applications.catalog.getVersion(
          principal,
          installation.appId,
          reference.versionId
        )
      : null;
    if (!version) throw new Error('data_application_invocation_invalid');
    // Classification comes from the frozen, owned package, never its display
    // name or a business operation claimed by model text. This does not grant
    // access to another application's result; its own consumer remains responsible.
    if (version.definition.key !== 'keeco.data') return null;
    const current = await this.current(actor, reference.installationId);
    const revision = (
      await this.options.applications.installations.revisions(principal, reference.installationId)
    ).find((entry) => entry.id === reference.revisionId);
    const capability = revision?.capabilities.find((entry) => entry.id === reference.capabilityId);
    const binding = revision?.bindings.find(
      (entry) => entry.capabilityId === reference.capabilityId
    );
    const source =
      revision && capability && binding ? { revision, capability, binding, version } : null;
    const operation = source?.binding.exportName;
    const implementation = dataChatCapabilities.find((entry) => entry.id === operation);
    const component = source?.version.definition.components.find(
      (entry) => entry.key === reference.componentKey
    );
    if (
      !current ||
      !source ||
      !implementation ||
      current.binding.versionId !== reference.versionId ||
      source.revision.versionId !== reference.versionId ||
      source.revision.controlRevision !== reference.controlRevision ||
      source.binding.componentKey !== reference.componentKey ||
      component?.driver !== 'host' ||
      component.service !== 'keeco.data' ||
      source.version.definition.kind !== 'builtin' ||
      tool.operations[0] !== operation ||
      source.capability.kind !== (implementation.sideEffect === 'none' ? 'resource' : 'action') ||
      executionValueDigest(source.capability.inputSchema) !==
        executionValueDigest(implementation.inputSchema)
    )
      throw new Error('data_application_invocation_invalid');
    const application = await this.resolveHistorical(actor, {
      ...current.binding,
      revisionId: reference.revisionId,
      controlRevision: reference.controlRevision
    });
    return { application, operation: implementation.id as DataChatTool };
  }

  async resolveHistorical(actor: StandardActor, binding: DataApplicationBinding) {
    const current = await this.current(actor, binding.installationId);
    if (!current) throw new ApplicationError('app_unavailable');
    const revisions = await this.options.applications.installations.revisions(
      { kind: 'local-owner', id: current.owner.ownerId },
      binding.installationId
    );
    const original = revisions.find((entry) => entry.id === binding.revisionId);
    if (
      !original ||
      original.versionId !== binding.versionId ||
      original.controlRevision !== binding.controlRevision ||
      current.binding.appId !== binding.appId ||
      current.binding.versionId !== binding.versionId ||
      current.binding.artifactDigest !== binding.artifactDigest
    )
      throw new ApplicationError('app_conflict');
    // The consumer still uses assert/withCommit and current resource permissions.
    // Only a recorded preparation of the same installation and release survives
    // restart; live execution continues to require an exact preparation match.
    return current.binding;
  }

  private async validated(actor: StandardActor, binding: DataApplicationBinding) {
    const current = await this.current(actor, binding.installationId);
    if (!current) throw new ApplicationError('app_unavailable');
    if (
      (Object.keys(current.binding) as (keyof DataApplicationBinding)[]).some(
        (key) => current.binding[key] !== binding[key]
      )
    )
      throw new ApplicationError('app_conflict');
    return current;
  }

  async assert(actor: StandardActor, binding: DataApplicationBinding): Promise<void> {
    const scope = this.use();
    if (scope?.key === this.key(actor, binding)) {
      const owner = await this.options.currentOwner();
      if (
        !owner ||
        (Object.keys(scope.owner) as (keyof LocalOwner)[]).some(
          (key) => owner[key] !== scope.owner[key]
        )
      )
        throw new ApplicationError('app_forbidden');
      // The original installation/permission predicates remain installed on every
      // read and write. Re-execute them for cached disclosures, not catalog discovery.
      await this.options.database.query('SELECT 1');
      this.use();
      return;
    }
    await this.validated(actor, binding);
  }

  async withCommit<T>(
    actor: StandardActor,
    binding: DataApplicationBinding,
    task: () => Promise<T>
  ): Promise<T> {
    const parent = this.use();
    const key = this.key(actor, binding);
    const current = parent?.key === key ? null : await this.validated(actor, binding);
    const owner = current?.owner ?? parent!.owner;
    const consume = () =>
      this.options.database.withReadConsumerGuard(async () => {
        const lifetime = this.options.lifetime();
        const scope: Use = { active: true, key, owner: structuredClone(owner), parent, lifetime };
        try {
          return await this.options.database.withLifecycleCommitGuard(lifetime, () =>
            this.uses.run(scope, async () => {
              await this.assert(actor, binding);
              const result = await task();
              await this.assert(actor, binding);
              return result;
            })
          );
        } finally {
          scope.active = false;
        }
      });
    return current
      ? this.options.applications.withUseCommitGuard(current.admitted, consume)
      : consume();
  }
}
