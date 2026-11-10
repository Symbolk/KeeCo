import type { AppStoreServices } from '@keeco/plugins/composition';
import type { MeetingApplicationGuard } from '@keeco/plugins/builtin/meeting';
import { SqliteOwnerError } from '@keeco/storage';
import { AppStoreError } from '@keeco/app-store';

const failure = (statusCode: number, message: string) =>
  Object.assign(new Error(message), { statusCode, applicationPublicMessage: message });
/** Current owner/application intersection. Native callers additionally carry their original Run/call proof. */
export function localMeetingAuthority(options: {
  appStore: AppStoreServices;
  owner(): Promise<{ ownerId: string; deviceId: string; tenantId: string; userId: string } | null>;
  policy<T>(ownerId: string, capability: string, action: () => Promise<T>): Promise<T>;
  fence(): Promise<void>;
}): MeetingApplicationGuard {
  return async (actor, permission, action) => {
    try {
      const owner = await options.owner();
      if (
        !owner ||
        actor.ownerId !== owner.ownerId ||
        actor.tenantId !== owner.tenantId ||
        actor.userId !== owner.userId
      )
        throw failure(403, '会议不属于当前本机所有者。');
      const host = options.appStore.meetingHost,
        admitted = await host?.admitted(),
        guard = options.appStore.installations.withUseCommitGuard;
      if (!admitted || !guard) throw failure(503, '会议暂不可用，请在应用商店查看状态或重试。');
      return (await guard.call(
        options.appStore.installations,
        admitted.installation,
        admitted.scope,
        () =>
          options.policy(owner.ownerId, permission, async () => {
            const result = await action();
            // Executes the captured SQL policy and installation predicates before disclosure.
            await options.fence();
            return result;
          })
      )) as Awaited<ReturnType<typeof action>>;
    } catch (error) {
      if (
        (error instanceof SqliteOwnerError && error.code === 'sqlite_compare_and_swap_failed') ||
        (error instanceof AppStoreError && error.code === 'app_store_operation_stale')
      )
        throw failure(409, '会议状态或权限已变更，请重试。');
      throw error;
    }
  };
}
