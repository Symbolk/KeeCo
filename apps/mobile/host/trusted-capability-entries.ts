import { mobileCapabilityPayloads } from '@keeco/contracts/mobile-capability';
import {
  SYSTEM_PERMISSION_KEY,
  type CapabilityPermissions
} from '@keeco/execution-plane/harness-portable';
import type { TrustedEntryHandler } from './trusted-engine-core.js';
import type { TrustedLocalOwnerView } from './trusted-entries.js';

/** Read the owner's authorization activity. The ABI never supplies an actor. */
export function buildTrustedCapabilityEntries(
  permissions: CapabilityPermissions,
  resolveOwner: () => Promise<TrustedLocalOwnerView | null>
): Map<string, TrustedEntryHandler> {
  const retired = {
    ok: false,
    status: 410,
    code: 'capability_settings_retired',
    message: '此接口已退役。'
  };
  const actor = async () => {
    const owner = await resolveOwner();
    if (!owner?.scope) throw new Error('local_owner_required');
    return owner.scope.userId;
  };
  return new Map(
    Object.keys(mobileCapabilityPayloads).map((operation) => [
      operation,
      async (raw) => {
        try {
          const source = await actor();
          if (operation !== 'permission.activity.list') return retired;
          const input = mobileCapabilityPayloads['permission.activity.list'].safeParse(raw);
          if (!input.success)
            return {
              ok: false,
              status: 400,
              code: 'invalid_permission_activity_request',
              message: '权限记录查询无效。'
            };
          return await permissions.snapshot(
            source,
            input.data.scope === 'all' ? SYSTEM_PERMISSION_KEY : input.data.executorKey
          );
        } catch (error) {
          const auth = error instanceof Error && error.message === 'local_owner_required';
          return {
            ok: false,
            status: auth ? 401 : 409,
            code: auth ? 'local_owner_required' : 'permission_activity_unavailable',
            message: auth ? '请重新打开 KeeCo。' : '暂时无法读取权限记录。'
          };
        }
      }
    ])
  );
}
