import { expect } from 'vitest';
import { newEntityId } from '@keeco/ids';
import type { ConnectionCoreStore } from '@keeco/connections';

export async function assertExternalAccountBinding(
  store: ConnectionCoreStore,
  read: (id: string) => Promise<Record<string, unknown>>
) {
  const app = await store.saveApp({
    providerId: 'feishu',
    appType: 'enterprise',
    clientType: 'confidential',
    clientId: `isolated-${newEntityId()}`,
    tenantId: 'external-account-contract',
    redirectUris: []
  });
  for (const tenantKey of [null, 'external-tenant']) {
    const input = {
      providerId: 'feishu',
      providerAppId: app.appId,
      subject: newEntityId(),
      tenantKey,
      label: 'Original'
    };
    const original = await store.upsertExternalAccount(input);
    const stored = await read(original.id);
    expect(await store.externalAccountOf(original.id)).toEqual(original);
    expect(await store.externalAccountOf(newEntityId())).toBeNull();
    const refusals = await Promise.allSettled([
      store.upsertExternalAccount({ ...input, tenantKey: 'another-tenant', label: 'Replaced' }),
      store.upsertExternalAccount({ ...input, providerId: 'another-provider', label: 'Replaced' })
    ]);
    for (const refusal of refusals)
      expect(refusal).toMatchObject({
        status: 'rejected',
        reason: { code: 'connection_core_conflict' }
      });
    expect(await read(original.id)).toEqual(stored);
    const renamed = await store.upsertExternalAccount({ ...input, label: 'Renamed' });
    expect(await store.externalAccountOf(original.id)).toEqual(renamed);
    expect(renamed).toMatchObject({ id: original.id, tenantKey, label: 'Renamed' });
  }
}
