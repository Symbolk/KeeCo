import { mobileCapabilityPayloads } from '@keeco/contracts/mobile-capability';
import type { CapabilityPermissions } from '@keeco/execution-plane/harness-portable';
import type { TrustedEntryHandler } from './trusted-engine-core.js';
import type { TrustedAccountView } from './trusted-entries.js';

/** Shared account settings, CAS and audit; the ABI never supplies an actor. */
export function buildTrustedCapabilityEntries(
  permissions: CapabilityPermissions,
  resolveAccount: () => Promise<TrustedAccountView | null>
): Map<string, TrustedEntryHandler> {
  const actor = async () => {
    const account = await resolveAccount();
    if (!account?.ownerUser) throw new Error('account_authentication_required');
    return account.ownerUser.userId;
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
            return await permissions.setEnabledBatch(
              source,
              input.items,
              input.enabled,
              input.executorKey
            );
          }
          const input = mobileCapabilityPayloads['capability.mode.set'].parse(raw);
          return await permissions.setMode(source, input, input.mode, input.executorKey);
        } catch (error) {
          const auth =
            error instanceof Error && error.message === 'account_authentication_required';
          return {
            ok: false,
            status: auth ? 401 : 409,
            code: auth ? 'account_authentication_required' : 'capability_setting_conflict',
            message: auth ? '请先解锁本机账号。' : '授权状态或使用条件已变化，请重新确认。'
          };
        }
      }
    ])
  );
}
