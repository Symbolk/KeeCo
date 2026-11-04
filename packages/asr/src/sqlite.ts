import { AsrError, type AsrSettings, type AsrUserPreference } from './types.js';
import type { AsrStore } from './store.js';

export interface AsrOwnerDatabase {
  query(
    sql: string,
    params: (string | number | null)[]
  ): Promise<{ rows: Record<string, unknown>[] }>;
  migrate(
    domain: string,
    version: number,
    statements: { sql: string; script?: boolean; expectRows?: number }[]
  ): Promise<void>;
}

export interface AsrAccountCipher {
  seal(plaintext: string, aad: Uint8Array): Promise<string>;
  unseal(ciphertext: string, aad: Uint8Array): Promise<string>;
}

/** Local speech preferences are scoped to the installation owner; legacy ciphertext retains its authenticated AAD. */
export class SqliteAsrStore implements AsrStore {
  private constructor(
    private readonly db: AsrOwnerDatabase,
    private readonly cipher: AsrAccountCipher
  ) {}

  static async open(db: AsrOwnerDatabase, cipher: AsrAccountCipher): Promise<SqliteAsrStore> {
    const version = Number(
      (await db.query("SELECT version FROM keeco_schema_versions WHERE domain='asr'", []))
        .rows[0]?.['version'] ?? 0
    );
    if (version <= 1)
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
    await db.migrate('asr', 2, [
      {
        sql: 'SELECT p.account_id FROM asr_account_preferences p LEFT JOIN host_owner_legacy_accounts m ON m.account_id=p.account_id WHERE m.owner_id IS NULL',
        expectRows: 0
      },
      {
        script: true,
        sql: `
        CREATE TABLE host_speech_preferences (
          owner_id TEXT PRIMARY KEY REFERENCES host_owners(owner_id),
          mode TEXT NOT NULL CHECK(mode IN ('browser','stream')), provider TEXT NOT NULL,
          sealed_config TEXT NOT NULL, sealed_aad TEXT NOT NULL, updated_at TEXT NOT NULL);
        INSERT INTO host_speech_preferences
          SELECT m.owner_id,p.mode,p.provider,p.sealed_config,
            'asr-account-config'||char(0)||p.account_id||char(0)||p.provider,p.updated_at
          FROM asr_account_preferences p JOIN host_owner_legacy_accounts m ON m.account_id=p.account_id;
        DROP TABLE asr_account_preferences;
      `
      }
    ]);
    return new SqliteAsrStore(db, cipher);
  }

  async getSettings(tenantId: string): Promise<AsrSettings> {
    return { tenantId, enabled: false, provider: '', config: {}, updatedAt: null };
  }

  async upsertSettings(): Promise<void> {
    throw new AsrError('asr_invalid', '本机只使用已配置的个人语音服务。');
  }

  private async ownerId(tenantId: string, userId: string): Promise<string> {
    const row = (
      await this.db.query(
        `SELECT h.owner_id FROM host_owners h
      JOIN identity_users u ON u.id=h.owner_user_id AND u.status='active'
      JOIN identity_tenants t ON t.id=h.tenant_id AND t.status='active'
      WHERE h.tenant_id=? AND h.owner_user_id=?`,
        [tenantId, userId]
      )
    ).rows[0];
    if (!row) throw new AsrError('asr_invalid', '本机会话不可用，请重新打开 KeeCo。');
    return String(row['owner_id']);
  }

  async getPreference(tenantId: string, userId: string): Promise<AsrUserPreference> {
    const ownerId = await this.ownerId(tenantId, userId);
    const row = (
      await this.db.query('SELECT * FROM host_speech_preferences WHERE owner_id=?', [ownerId])
    ).rows[0];
    if (!row) return { tenantId, userId: userId, mode: 'stream', provider: '', config: {} };
    try {
      const provider = String(row['provider']);
      const aad = String(row['sealed_aad']);
      if (aad !== `asr-owner-config\0${ownerId}\0${provider}`) {
        const aliases = (
          await this.db.query(
            'SELECT account_id FROM host_owner_legacy_accounts WHERE owner_id=?',
            [ownerId]
          )
        ).rows;
        if (
          !aliases.some(
            (alias) => aad === `asr-account-config\0${String(alias['account_id'])}\0${provider}`
          )
        )
          throw new Error('speech_cipher_binding_invalid');
      }
      const config: unknown = JSON.parse(
        await this.cipher.unseal(String(row['sealed_config']), new TextEncoder().encode(aad))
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
        userId: userId,
        mode: row['mode'] as AsrUserPreference['mode'],
        provider: row['provider'] as AsrUserPreference['provider'],
        config: config as Record<string, string>
      };
    } catch {
      throw new AsrError('asr_preference_read', '无法解密个人语音配置，请确认系统密钥库可用。');
    }
  }

  async upsertPreference(
    tenantId: string,
    userId: string,
    preference: AsrUserPreference
  ): Promise<void> {
    const ownerId = await this.ownerId(tenantId, userId);
    const aad = `asr-owner-config\0${ownerId}\0${preference.provider}`;
    const sealed = await this.cipher.seal(
      JSON.stringify(preference.config),
      new TextEncoder().encode(aad)
    );
    await this.db.query(
      `INSERT INTO host_speech_preferences(owner_id,mode,provider,sealed_config,sealed_aad,updated_at)
      VALUES(?,?,?,?,?,?) ON CONFLICT(owner_id) DO UPDATE SET mode=excluded.mode,
      provider=excluded.provider,sealed_config=excluded.sealed_config,sealed_aad=excluded.sealed_aad,updated_at=excluded.updated_at`,
      [ownerId, preference.mode, preference.provider, sealed, aad, new Date().toISOString()]
    );
  }
}
