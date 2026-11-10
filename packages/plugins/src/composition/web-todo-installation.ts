import { isDeepStrictEqual } from 'node:util';
import { AppStoreError, type AppStoreCatalog, type AppStoreInstallations } from '@keeco/app-store';
import type {
  BoundApplicationSource,
  BoundTool,
  ExecutionBindingAuthorityDeps,
  ExecutionPrincipal
} from '@keeco/agent-runtime';
import type { AppStoreOwner, AppStorePlanInput, AppStorePreparationTarget } from '@keeco/contracts';
import { AppStoreBuiltinHost, webTodosHostDefinition } from './app-store-agenda-host.js';
import { NativeAppStoreSource } from './app-store-native.js';
import type { PersonalTodos } from '../builtin/personal-todos/service.js';

export const isAccountTodoTool = (id: string) =>
  id === 'todos.read' || id === 'todos.create' || id === 'todos.update';

/** Preparation is a control-plane operation. Binding and use consume the original
 * installed plan and its pinned bytes, even if the published head has changed. */
export class WebTodoInstallations {
  private readonly source: NativeAppStoreSource;
  private readonly preparing = new Map<string, Promise<boolean>>();
  constructor(
    private readonly options: {
      catalog: AppStoreCatalog;
      installations: AppStoreInstallations;
      hostId(): Promise<string>;
      current(): PersonalTodos | undefined;
      owner(principal: ExecutionPrincipal, lock: boolean): Promise<AppStoreOwner>;
    }
  ) {
    this.source = new NativeAppStoreSource(options.catalog);
  }
  private async host(owner: AppStoreOwner) {
    const options = this.options;
    return new AppStoreBuiltinHost(
      options.catalog,
      options.installations,
      this.source,
      {
        owner,
        target: { kind: 'server-service', host: 'web', hostId: await options.hostId() },
        async probe() {
          const service = options.current();
          if (!service) throw new AppStoreError('app_store_host_unavailable');
          const facts = await service.probe();
          if (service !== options.current()) throw new AppStoreError('app_store_host_unavailable');
          return { ...webTodosHostDefinition.abi, ...facts };
        }
      },
      webTodosHostDefinition
    );
  }
  async target(owner: AppStoreOwner, host: AppStorePlanInput['host']) {
    return owner.kind === 'account' && host === 'web' && this.options.current()
      ? {
          kind: 'server-service' as const,
          host: 'web' as const,
          hostId: await this.options.hostId()
        }
      : null;
  }
  async requireSupported(
    owner: AppStoreOwner,
    input: Pick<AppStorePlanInput, 'itemId' | 'versionId' | 'host'>,
    target: AppStorePreparationTarget
  ) {
    if (owner.kind !== 'account') throw new AppStoreError('app_store_host_unavailable');
    const host = await this.host(owner);
    try {
      await host.requireSupported(owner, input, target);
    } finally {
      await host.dispose();
    }
  }
  async open(owner: AppStoreOwner, installationId: string) {
    if (owner.kind !== 'account') throw new AppStoreError('app_store_host_unavailable');
    const host = await this.host(owner);
    try {
      const use = await host.admittedTodos(undefined, installationId);
      if (!use) throw new AppStoreError('app_store_host_unavailable');
      await use.assertLive();
      return { path: webTodosHostDefinition.path };
    } finally {
      await host.dispose();
    }
  }
  async prepare(owner: AppStoreOwner) {
    if (owner.kind !== 'account') throw new AppStoreError('app_store_forbidden');
    const pending = this.preparing.get(owner.id);
    if (pending) return pending;
    const work = this.prepareAccount(owner).finally(() => this.preparing.delete(owner.id));
    this.preparing.set(owner.id, work);
    return work;
  }
  private async prepareAccount(owner: AppStoreOwner) {
    const host = await this.host(owner);
    try {
      if (await host.admittedTodos()) return true;
      await this.source.initializeKey(owner, 'todos');
      await host.tick();
      return Boolean(await host.admittedTodos());
    } finally {
      await host.dispose();
    }
  }
  async withHumanUse<T>(
    accountId: string,
    capabilities: readonly string[],
    action: (itemId: string) => Promise<T>
  ): Promise<T> {
    const owner = { kind: 'account' as const, id: accountId };
    const host = await this.host(owner);
    try {
      let use = await host.admittedTodos();
      if (!use) {
        // A new owner can open the shipped application before the post-login warmup.
        await this.prepare(owner);
        use = await host.admittedTodos();
      }
      if (
        !use ||
        !capabilities.every((capability) =>
          use.plan.graph[0]!.manifest.permissions.includes(capability)
        )
      )
        throw new AppStoreError('app_store_host_unavailable');
      const installations = this.options.installations;
      if (!installations.withUseCommitGuard) throw new AppStoreError('app_store_admission_denied');
      const active = use;
      return await installations.withUseCommitGuard(
        active.installation,
        active.scope,
        async () => {
          await active.assertLive();
          const result = await action(active.plan.itemId);
          await active.assertLive();
          return result;
        },
        active.revision.id
      );
    } finally {
      await host.dispose();
    }
  }
  private async use(
    principal: ExecutionPrincipal,
    tool: BoundTool,
    retained?: BoundApplicationSource
  ) {
    if (!isAccountTodoTool(tool.capability) || tool.plugin || tool.connector || tool.workflow)
      throw new AppStoreError('app_store_admission_denied');
    const owner = await this.options.owner(principal, false);
    const host = await this.host(owner);
    const use = await host.admittedTodos(
      tool.capability,
      retained?.installationId,
      retained?.revisionId
    );
    if (!use) throw new AppStoreError('app_store_host_unavailable');
    const pin: BoundApplicationSource = {
      itemId: use.plan.itemId,
      versionId: use.plan.versionId,
      installationId: use.installation.id,
      revisionId: use.revision.id,
      artifactDigest: use.plan.graph[0]!.artifactDigest
    };
    if (retained && !isDeepStrictEqual(pin, retained))
      throw new AppStoreError('app_store_admission_denied');
    return { ...use, pin };
  }
  readonly bindings: NonNullable<ExecutionBindingAuthorityDeps['applicationSources']> = {
    resolve: async (principal, tool) => {
      if (!isAccountTodoTool(tool.capability)) return undefined;
      if (
        principal.subject.kind !== 'user' ||
        principal.accountAuthentication?.kind !== 'account-session' ||
        principal.peerAccess ||
        principal.delegatedBy ||
        principal.localOwnerAuthentication
      )
        return null;
      try {
        return [(await this.use(principal, tool)).pin];
      } catch (error) {
        if (error instanceof AppStoreError && error.code === 'app_store_host_unavailable')
          return null;
        throw error;
      }
    },
    revalidate: async (principal, tool) => {
      if (tool.applicationSources?.length !== 1)
        throw new AppStoreError('app_store_admission_denied');
      await this.use(principal, tool, tool.applicationSources[0]);
    },
    withCommitGuard: async (principal, tools, task, admission) => {
      if (!tools.length) return task();
      const first = tools[0]!;
      const pin = first.applicationSources?.[0];
      if (
        !pin ||
        tools.some(
          (t) =>
            !isAccountTodoTool(t.capability) ||
            t.applicationSources?.length !== 1 ||
            !isDeepStrictEqual(pin, t.applicationSources[0])
        )
      )
        throw new AppStoreError('app_store_admission_denied');
      const use = await this.use(principal, first, pin);
      if (admission?.newAdmission && use.installation.effectiveRevisionId !== pin.revisionId)
        throw new AppStoreError('app_store_operation_stale');
      const installations = this.options.installations;
      if (!installations.withUseCommitGuard) throw new AppStoreError('app_store_admission_denied');
      return installations.withUseCommitGuard(
        use.installation,
        use.scope,
        async () => {
          await this.options.owner(principal, true);
          for (const tool of tools)
            if (!use.plan.graph[0]!.manifest.permissions.includes(tool.capability))
              throw new AppStoreError('app_store_admission_denied');
          await use.assertLive();
          const result = await task();
          await use.assertLive();
          await this.options.owner(principal, true);
          return result;
        },
        pin.revisionId
      );
    }
  };
}
