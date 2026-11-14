import { mobileCapabilityPayloads } from '@keeco/contracts/mobile-capability';
import type { CapabilityPermissions } from '@keeco/execution-plane/harness-portable';
import type { TrustedEntryHandler } from './trusted-engine-core.js';
import type { TrustedLocalOwnerView } from './trusted-entries.js';

/** Shared owner settings, CAS and audit; the ABI never supplies an actor. */
export function buildTrustedCapabilityEntries(
  permissions: CapabilityPermissions,
  resolveOwner: () => Promise<TrustedLocalOwnerView | null>
): Map<string, TrustedEntryHandler> {
  const useInstallationSwitch = {
    ok: false,
    status: 410,
    code: 'use_installation_switch',
    message: '请通过顶层开关管理可用性。'
  };
  const actor = async () => {
    const owner = await resolveOwner();
    if (!owner?.scope) throw new Error('local_owner_required');
    return owner.scope.userId;
  };
  return new Map(
    Object.entries(mobileCapabilityPayloads).map(([operation, schema]) => [
      operation,
      async (raw) => {
        const parsed = schema.safeParse(raw);
        if (!parsed.success)
          return {
            ok: false,
            status: 400,
            code: 'invalid_capability_setting',
            message: '授权设置无效。'
          };
        try {
          const source = await actor();
          if (operation === 'capability.authorizations.list')
            return await permissions.snapshot(
              source,
              mobileCapabilityPayloads['capability.authorizations.list'].parse(raw).executorKey
            );
          if (operation === 'capability.settings.batch') {
            const input = mobileCapabilityPayloads['capability.settings.batch'].parse(raw);
            if (input.items.some((item) => permissions.usesProviderAvailability(item.capability)))
              return useInstallationSwitch;
            return await permissions.setEnabledBatch(
              source,
              input.items,
              input.enabled,
              input.executorKey
            );
          }
          const input = mobileCapabilityPayloads['capability.mode.set'].parse(raw);
          if (permissions.usesProviderAvailability(input.capability)) return useInstallationSwitch;
          return await permissions.setMode(source, input, input.mode, input.executorKey);
        } catch (error) {
          const auth = error instanceof Error && error.message === 'local_owner_required';
          return {
            ok: false,
            status: auth ? 401 : 409,
            code: auth ? 'local_owner_required' : 'capability_setting_conflict',
            message: auth ? '请重新打开 KeeCo。' : '授权状态或使用条件已变化，请重新确认。'
          };
        }
      }
    ])
  );
}
