import { isBindingIntact, type BoundApplicationSource, type RunRecord } from '@keeco/agent-runtime';
import type { InstalledApplicationSourceAdapter } from './app-store-source-bindings.js';
import type { ApplicationPermissionScope } from '@keeco/execution-plane';
import type { AppStoreServices } from '@keeco/plugins/composition';
import type { TodoAdmission } from '@keeco/plugins/builtin/personal-todos';
import type { AuthorizationPortService, ResourceEvaluator } from '@keeco/identity';
import { newEntityId } from '@keeco/ids';
import { SqliteOwnerError } from '@keeco/storage';

const failure = (statusCode: number, message: string) =>
  Object.assign(new Error(message), { statusCode, todoPublicMessage: message });
type TodoHost = NonNullable<AppStoreServices['todosHost']>;
type TodoUse = NonNullable<Awaited<ReturnType<TodoHost['admittedTodos']>>>;

export function installedTodoSource(
  itemId: string,
  host: () => TodoHost | undefined,
  legacyScope: (run: RunRecord, capability: string) => Promise<ApplicationPermissionScope | null>
) {
  const source: InstalledApplicationSourceAdapter = {
    itemId,
    capabilities: ['todos.read', 'todos.create', 'todos.update', 'todos.delete'],
    async resolve(owner, installationId, revisionId) {
      const use = await host()?.admittedTodos(undefined, installationId, revisionId);
      if (
        !use ||
        use.installation.itemId !== itemId ||
        owner.kind !== 'local-owner' ||
        use.scope.owner.id !== owner.id ||
        use.scope.owner.kind !== owner.kind
      )
        throw failure(409, '待办应用版本不可用。');
      const root = use.plan.graph[0]!;
      return {
        capabilities: root.manifest.permissions,
        pin: {
          itemId,
          installationId,
          revisionId: use.revision.id,
          versionId: use.plan.versionId,
          artifactDigest: root.artifactDigest
        },
        scope: use.scope,
        consume: async (task) => {
          await use.assertLive();
          const result = await task();
          await use.assertLive();
          return result;
        }
      };
    },
    selected: async () => true
  };
  return {
    source,
    async forRun(run: RunRecord | null, capability: string): Promise<TodoUse | null> {
      if (
        !run?.binding ||
        !run.binding.principal.localOwnerAuthentication ||
        !isBindingIntact(run.binding)
      )
        return null;
      const tool = run.binding.tools.find((entry) => entry.capability === capability);
      if (!tool) return null;
      let pin: BoundApplicationSource | ApplicationPermissionScope | undefined;
      if (tool.applicationSources !== undefined) {
        if (tool.applicationSources.length !== 1 || tool.applicationSources[0]?.itemId !== itemId)
          return null;
        pin = tool.applicationSources[0];
      } else {
        // A historical Run can prove its revision through its immutable declaration.
        pin = (await legacyScope(run, capability)) ?? undefined;
      }
      // Pre-pin runs with no original declaration cannot prove an installed revision.
      if (!pin) return null;
      const use = await host()?.admittedTodos(capability, pin.installationId, pin.revisionId);
      if (
        !use ||
        use.scope.owner.kind !== 'local-owner' ||
        use.scope.owner.id !== run.binding.principal.localOwnerAuthentication.ownerId ||
        use.installation.itemId !== itemId
      )
        return null;
      if (
        use.plan.versionId !== pin.versionId ||
        ('artifactDigest' in pin && use.plan.graph[0]?.artifactDigest !== pin.artifactDigest) ||
        ('controlRevision' in pin &&
          use.revision.evidence.preparation?.controlRevision !== pin.controlRevision)
      )
        return null;
      return use;
    }
  };
}

/** Same device authorization and installation/policy commit authorities as other builtins. */
export function localTodosAuthority(options: {
  appStore: AppStoreServices;
  authorization: Pick<AuthorizationPortService, 'authorize'>;
  owner: () => Promise<{
    ownerId: string;
    deviceId: string;
    userId: string;
    tenantId: string;
  } | null>;
  runAdmission(runId: string, capability: string): Promise<TodoUse | null>;
  policy<T>(ownerId: string, capability: string, action: () => Promise<T>): Promise<T>;
}): { admission: TodoAdmission; evaluator: ResourceEvaluator } {
  return {
    evaluator: {
      authority: 'device',
      async evaluate(request) {
        const owner = await options.owner(),
          principal = request.principal;
        const allowed =
          owner &&
          principal.kind === 'local-owner' &&
          principal.ownerId === owner.ownerId &&
          principal.deviceId === owner.deviceId &&
          principal.scope.userId === owner.userId &&
          principal.scope.tenantId === owner.tenantId &&
          request.action === 'application.invoke' &&
          request.resource.type === 'todos' &&
          request.resource.id === owner.ownerId;
        return allowed
          ? {
              effect: 'allow',
              decisionId: newEntityId(),
              policyVersion: 'todos-local-owner-v1',
              expiresAt: null,
              obligations: [{ kind: 'audit' }]
            }
          : { effect: 'deny', decisionId: newEntityId(), reason: 'todos_owner_required' };
      }
    },
    async admission(invocation, ownerId, capability, action) {
      try {
        const owner = await options.owner(),
          principal = invocation.principal;
        if (!owner || owner.ownerId !== ownerId || !('scope' in principal))
          throw failure(403, '当前设备无权访问此待办。');
        if (
          invocation.kind === 'agent'
            ? principal.kind !== 'agent-run' || invocation.context.capabilityId !== capability
            : principal.kind !== 'local-owner'
        )
          throw failure(403, '待办调用缺少受信主体。');
        const decision = await options.authorization.authorize({
          principal,
          action: 'application.invoke',
          resource: { type: 'todos', id: ownerId, scope: principal.scope },
          context: invocation.kind === 'agent' ? invocation.context : { operation: capability }
        });
        if (decision.effect !== 'allow') throw failure(403, '待办访问未获授权。');
        const host = options.appStore.todosHost,
          admitted =
            invocation.kind === 'agent'
              ? await options.runAdmission(invocation.principal.runId, capability)
              : await host?.admitted(capability);
        const guard = options.appStore.installations.withUseCommitGuard;
        if (!admitted || !guard) throw failure(409, '待办暂不可用，请在应用商店查看状态或重试。');
        return (await guard.call(
          options.appStore.installations,
          admitted.installation,
          admitted.scope,
          async () => {
            await admitted.assertLive();
            return options.policy(ownerId, capability, () =>
              invocation.kind === 'agent' ? invocation.withCommitGuard(action) : action()
            );
          },
          invocation.kind === 'agent' ? admitted.revision.id : undefined
        )) as Awaited<ReturnType<typeof action>>;
      } catch (error) {
        if (error instanceof SqliteOwnerError && error.code === 'sqlite_compare_and_swap_failed')
          throw failure(409, '待办状态或权限已变更，请重新打开后重试。');
        throw error;
      }
    }
  };
}
