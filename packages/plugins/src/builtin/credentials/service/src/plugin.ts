import { Service, type Context, type Plugin } from '@keeco/cordis';
import type { CredentialKey } from './key.js';
import type {
  CredentialRecordEntry,
  CredentialRecordInfo,
  CredentialStore,
  OpenedCredential
} from './store.js';

declare module '@keeco/cordis' {
  interface Context {
    credentials: CredentialHost;
  }
}

/** `ctx.credentials`. Channel plugins and any later owner resolve records here. */
export class CredentialHost extends Service {
  constructor(
    ctx: Context,
    private readonly store: CredentialStore
  ) {
    super(ctx, 'credentials');
  }

  readRecord(tenantId: string, key: CredentialKey): Promise<unknown | undefined> {
    return this.store.readRecord(tenantId, key);
  }

  describeRecord(tenantId: string, key: CredentialKey): Promise<CredentialRecordInfo> {
    return this.store.describeRecord(tenantId, key);
  }

  listRecords(tenantId: string): Promise<readonly CredentialRecordEntry[]> {
    return this.store.listRecords(tenantId);
  }

  modifyRecord(
    tenantId: string,
    key: CredentialKey,
    mutate: (current: unknown | undefined) => Promise<unknown | undefined> | unknown | undefined
  ): Promise<unknown | undefined> {
    return this.store.modifyRecord(tenantId, key, mutate);
  }

  deleteRecord(tenantId: string, key: CredentialKey): Promise<void> {
    return this.store.deleteRecord(tenantId, key);
  }

  readSole(key: CredentialKey): Promise<OpenedCredential | undefined> {
    return this.store.readSole(key);
  }
}

export function createCredentialsPlugin(store: CredentialStore): Plugin.Object {
  return {
    name: 'keeco-credentials',
    apply(ctx) {
      new CredentialHost(ctx, store);
    }
  };
}
