import type { AppStoreServices } from '@keeco/plugins/composition';
import type { TodoAdmission } from '@keeco/plugins/builtin/personal-todos';
import type { AuthorizationPortService, ResourceEvaluator } from '@keeco/identity';
import { newEntityId } from '@keeco/ids';
import { SqliteOwnerError } from '@keeco/storage';

const failure = (statusCode: number, message: string) =>
  Object.assign(new Error(message), { statusCode, todoPublicMessage: message });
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
          admitted = await host?.admitted();
        const guard = options.appStore.installations.withUseCommitGuard;
        if (!admitted || !guard) throw failure(409, '待办暂不可用，请在应用商店查看状态或重试。');
        return (await guard.call(
          options.appStore.installations,
          admitted.installation,
          admitted.scope,
          async () => {
            if (!(await host?.admitted())) throw failure(409, '待办状态已变更，请重新打开后重试。');
            return options.policy(ownerId, capability, () =>
              invocation.kind === 'agent' ? invocation.withCommitGuard(action) : action()
            );
          }
        )) as Awaited<ReturnType<typeof action>>;
      } catch (error) {
        if (error instanceof SqliteOwnerError && error.code === 'sqlite_compare_and_swap_failed')
          throw failure(409, '待办状态或权限已变更，请重新打开后重试。');
        throw error;
      }
    }
  };
}
