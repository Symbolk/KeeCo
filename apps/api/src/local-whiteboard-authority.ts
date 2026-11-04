import type { AppStoreServices } from '@keeco/plugins/composition';
import type { WhiteboardApplicationGuard } from '@keeco/plugins/builtin/whiteboard';
import { SqliteOwnerError } from '@keeco/storage';
import { AppStoreError } from '@keeco/app-store';

const failure = (statusCode: number, message: string) =>
  Object.assign(new Error(message), { statusCode, applicationPublicMessage: message });
/** Original owner and application authority, enclosing the original native invocation when present. */
export function localWhiteboardAuthority(options: {
  appStore: AppStoreServices;
  owner(): Promise<{ ownerId: string; userId: string; tenantId: string } | null>;
  policy<T>(ownerId: string, permission: string, action: () => Promise<T>): Promise<T>;
  fence(): Promise<void>;
}): WhiteboardApplicationGuard {
  return async (actor, permission, action) => {
    try {
      const owner = await options.owner();
      if (!owner || owner.ownerId !== actor.ownerId)
        throw failure(403, '白板不属于当前本机所有者。');
      const admitted = await options.appStore.whiteboardHost?.admitted();
      const guard = options.appStore.installations.withUseCommitGuard;
      if (!admitted || !guard) throw failure(503, '白板暂不可用，请在应用商店查看状态或重试。');
      return (await guard.call(
        options.appStore.installations,
        admitted.installation,
        admitted.scope,
        () =>
          options.policy(owner.ownerId, permission, async () => {
            actor.signal?.throwIfAborted();
            const result = await action();
            actor.signal?.throwIfAborted();
            await options.fence();
            actor.signal?.throwIfAborted();
            return result;
          })
      )) as Awaited<ReturnType<typeof action>>;
    } catch (error) {
      if (
        (error instanceof SqliteOwnerError && error.code === 'sqlite_compare_and_swap_failed') ||
        (error instanceof AppStoreError && error.code === 'app_store_operation_stale')
      )
        throw failure(409, '白板状态或权限已变更，请重试。');
      throw error;
    }
  };
}
