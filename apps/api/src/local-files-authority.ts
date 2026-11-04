import type { AppStoreServices } from '@keeco/plugins/composition';
import type { FileAdmission } from '@keeco/plugins/builtin/files';
import type { AuthorizationPortService, ResourceEvaluator } from '@keeco/identity';
import { newEntityId } from '@keeco/ids';
import { executionValueDigest } from '@keeco/agent-runtime';
import { SqliteOwnerError } from '@keeco/storage';

const failure = (statusCode: number, message: string) =>
  Object.assign(new Error(message), { statusCode, applicationPublicMessage: message });
export function localFilesAuthority(options: {
  appStore: AppStoreServices;
  authorization: Pick<AuthorizationPortService, 'authorize'>;
  owner(): Promise<{ ownerId: string; deviceId: string; tenantId: string; userId: string } | null>;
  hostProfile: 'desktop' | 'mobile';
  fence(): Promise<void>;
  policy<T>(ownerId: string, capability: string, action: () => Promise<T>): Promise<T>;
}): {
  admission: FileAdmission;
  evaluator: ResourceEvaluator;
  input<T>(
    scope: { tenantId: string; userId: string },
    validate: () => Promise<void>,
    action: () => Promise<T>
  ): Promise<T>;
} {
  return {
    async input(scope, validate, action) {
      const owner = await options.owner();
      if (!owner || owner.tenantId !== scope.tenantId || owner.userId !== scope.userId)
        throw failure(403, '文件输入不属于当前本机所有者。');
      await validate();
      const host = options.appStore.filesHost,
        admitted = await host?.admitted(),
        guard = options.appStore.installations.withUseCommitGuard;
      if (!admitted || !guard) throw failure(409, '文件暂不可用，请在应用商店查看状态或重试。');
      return (await guard.call(
        options.appStore.installations,
        admitted.installation,
        admitted.scope,
        () =>
          options.policy(owner.ownerId, 'files.read', async () => {
            await validate();
            const result = await action();
            await validate();
            await options.fence();
            return result;
          })
      )) as Awaited<ReturnType<typeof action>>;
    },
    evaluator: {
      authority: 'device',
      async evaluate(request) {
        const owner = await options.owner(),
          p = request.principal;
        const allowed =
          owner &&
          p.kind === 'local-owner' &&
          p.ownerId === owner.ownerId &&
          p.deviceId === owner.deviceId &&
          p.scope.tenantId === owner.tenantId &&
          p.scope.userId === owner.userId &&
          request.action === 'application.invoke' &&
          request.resource.type === 'files' &&
          request.resource.id === owner.ownerId;
        return allowed
          ? {
              effect: 'allow',
              decisionId: newEntityId(),
              policyVersion: 'files-local-owner-v1',
              expiresAt: null,
              obligations: [{ kind: 'audit' }]
            }
          : { effect: 'deny', decisionId: newEntityId(), reason: 'files_owner_required' };
      }
    },
    async admission(invocation, scope, capability, args, action) {
      try {
        const owner = await options.owner(),
          principal = invocation.principal;
        if (
          !owner ||
          scope.tenantId !== owner.tenantId ||
          scope.userId !== owner.userId ||
          !('scope' in principal)
        )
          throw failure(403, '当前设备无权访问此文件。');
        if (
          invocation.kind === 'agent'
            ? principal.kind !== 'agent-run' ||
              invocation.context.capabilityId !== capability ||
              invocation.context.argumentsDigest !== executionValueDigest(args)
            : principal.kind !== 'local-owner'
        )
          throw failure(403, '文件调用缺少受信主体或参数已变化。');
        if (options.hostProfile === 'mobile' && capability === 'files.manage')
          throw failure(403, '此设备仅支持浏览和预览文件。');
        const decision = await options.authorization.authorize({
          principal,
          action: 'application.invoke',
          resource: { type: 'files', id: owner.ownerId, scope: principal.scope },
          context: invocation.kind === 'agent' ? invocation.context : { operation: capability }
        });
        if (decision.effect !== 'allow') throw failure(403, '文件访问未获授权。');
        const host = options.appStore.filesHost,
          admitted = await host?.admitted(),
          guard = options.appStore.installations.withUseCommitGuard;
        if (!admitted || !guard) throw failure(409, '文件暂不可用，请在应用商店查看状态或重试。');
        if (capability === 'session.attachment.read') {
          const version = await options.appStore.catalog.getVersion(
            admitted.scope.owner,
            admitted.plan.itemId,
            admitted.plan.versionId
          );
          if (
            !version?.manifest.capabilities.some(
              (entry) => entry.systemApp === 'files' && entry.operations.includes(capability)
            )
          )
            throw failure(409, '请更新文件应用后重试此附件读取。');
        }
        const needsRead =
          capability === 'session.attachment.read' ||
          capability === 'files.list' ||
          (capability === 'files.manage' &&
            (args.operation as { action?: string } | undefined)?.action === 'copy') ||
          args.requiresRead === true;
        return (await guard.call(
          options.appStore.installations,
          admitted.installation,
          admitted.scope,
          async () => {
            if (!(await host?.admitted())) throw failure(409, '文件状态已变更，请重试。');
            const guardedAction = async () => {
              const result = await action();
              await options.fence();
              return result;
            };
            const execute = () =>
              options.policy(owner.ownerId, capability, () =>
                invocation.kind === 'agent'
                  ? invocation.withCommitGuard(guardedAction)
                  : guardedAction()
              );
            return needsRead ? options.policy(owner.ownerId, 'files.read', execute) : execute();
          }
        )) as Awaited<ReturnType<typeof action>>;
      } catch (error) {
        if (error instanceof SqliteOwnerError && error.code === 'sqlite_compare_and_swap_failed')
          throw failure(409, '文件状态或权限已变更，请重试。');
        throw error;
      }
    }
  };
}
