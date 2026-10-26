import { AsrError, type AsrSettings, type AsrUserPreference } from './types.js';
import type { AsrStore } from './store.js';

export interface AsrOwnerDatabase {
  query(
    sql: string,
    params: (string | number | null)[]
  ): Promise<{ rows: Record<string, unknown>[] }>;
  migrate(domain: string, version: number, statements: { sql: string }[]): Promise<void>;
}

export interface AsrAccountCipher {
  seal(plaintext: string, aad: Uint8Array): Promise<string>;
  unseal(ciphertext: string, aad: Uint8Array): Promise<string>;
}

/** Personal preferences belong to the verified account, independent of membership. */
export class SqliteAsrStore implements AsrStore {
  private constructor(
    private readonly db: AsrOwnerDatabase,
    private readonly cipher: AsrAccountCipher
  ) {}

  static async open(db: AsrOwnerDatabase, cipher: AsrAccountCipher): Promise<SqliteAsrStore> {
    await db.migrate('asr', 1, [
      {
        sql: `CREATE TABLE asr_account_preferences (
      account_id TEXT PRIMARY KEY REFERENCES identity_accounts(id),
      mode TEXT NOT NULL CHECK(mode IN ('browser','stream')),
      provider TEXT NOT NULL,
      sealed_config TEXT NOT NULL,
      updated_at TEXT NOT NULL
    )`
      }
    ]);
    return new SqliteAsrStore(db, cipher);
  }

  async getSettings(tenantId: string): Promise<AsrSettings> {
    return { tenantId, enabled: false, provider: '', config: {}, updatedAt: null };
  }

  async upsertSettings(): Promise<void> {
    throw new AsrError('asr_invalid', '个人本地版只使用账号自行配置的语音服务。');
  }

  async getPreference(tenantId: string, accountId: string): Promise<AsrUserPreference> {
    const row = (
      await this.db.query('SELECT * FROM asr_account_preferences WHERE account_id=?', [accountId])
    ).rows[0];
    if (!row) return { tenantId, userId: accountId, mode: 'stream', provider: '', config: {} };
    try {
      const config: unknown = JSON.parse(
        await this.cipher.unseal(
          String(row['sealed_config']),
          this.aad(accountId, String(row['provider']))
        )
      );
      if (
        !config ||
        typeof config !== 'object' ||
        Array.isArray(config) ||
        Object.values(config).some((v) => typeof v !== 'string')
      )
        throw new Error('Invalid config');
      return {
        tenantId,
        userId: accountId,
        mode: row['mode'] as AsrUserPreference['mode'],
        provider: row['provider'] as AsrUserPreference['provider'],
        config: config as Record<string, string>
      };
    } catch {
      throw new AsrError('asr_preference_read', '无法解密个人语音配置，请确认系统密钥库可用。');
    }
  }

  async upsertPreference(
    _tenantId: string,
    accountId: string,
    preference: AsrUserPreference
  ): Promise<void> {
    const sealed = await this.cipher.seal(
      JSON.stringify(preference.config),
      this.aad(accountId, preference.provider)
    );
    await this.db.query(
      `INSERT INTO asr_account_preferences(account_id,mode,provider,sealed_config,updated_at)
      VALUES(?,?,?,?,?) ON CONFLICT(account_id) DO UPDATE SET mode=excluded.mode,
      provider=excluded.provider,sealed_config=excluded.sealed_config,updated_at=excluded.updated_at`,
      [accountId, preference.mode, preference.provider, sealed, new Date().toISOString()]
    );
  }

  private aad(accountId: string, provider: string): Uint8Array {
    return new TextEncoder().encode(`asr-account-config\0${accountId}\0${provider}`);
  }
}
