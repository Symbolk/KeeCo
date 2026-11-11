import type { Pool } from 'pg';
import type { SecretsBox } from '@keeco/secrets';
import { SkillHubError } from '@keeco/plugins/builtin/skills';
type Database = Pick<Pool, 'query'>;
type Secrets = Pick<SecretsBox, 'encrypt' | 'decrypt'>;

export function createPgSkillHubCredentialWriter(pool: Database, secretsBox: Secrets) {
  return {
    save: async (tenantId: string, sourceKey: string, apiKey: string) => {
      await pool.query(
        `INSERT INTO skill_hub_source_credentials (tenant_id, source_key, credential_ref)
                 VALUES ($1, $2, $3)
               ON CONFLICT (tenant_id, source_key)
                 DO UPDATE SET credential_ref = EXCLUDED.credential_ref, updated_at = now()`,
        [tenantId, sourceKey, secretsBox.encrypt(apiKey)]
      );
    },
    remove: async (tenantId: string, sourceKey: string) => {
      const result = await pool.query(
        'DELETE FROM skill_hub_source_credentials WHERE tenant_id = $1 AND source_key = $2',
        [tenantId, sourceKey]
      );
      return (result.rowCount ?? 0) === 1;
    },
    preview: async (tenantId: string, sourceKey: string) => {
      const row = (
        await pool.query<{ credential_ref: string }>(
          'SELECT credential_ref FROM skill_hub_source_credentials WHERE tenant_id = $1 AND source_key = $2',
          [tenantId, sourceKey]
        )
      ).rows[0];
      if (!row) return null;
      let plaintext: string;
      try {
        plaintext = secretsBox.decrypt(row.credential_ref);
      } catch {
        return '***';
      }
      const runes = [...plaintext];
      return runes.length <= 4
        ? '*'.repeat(runes.length)
        : `${runes.slice(0, 2).join('')}***${runes.slice(-2).join('')}`;
    }
  };
}

export function createPgSkillHubCredentialReader(
  pool: Database,
  secretsBox: Secrets | null,
  tenantId: string
) {
  return {
    resolveApiKey: async (sourceKey: string) => {
      const row = (
        await pool.query<{ credential_ref: string }>(
          'SELECT credential_ref FROM skill_hub_source_credentials WHERE tenant_id = $1 AND source_key = $2',
          [tenantId, sourceKey]
        )
      ).rows[0];
      if (!row) return null;
      if (!secretsBox)
        throw new SkillHubError(
          'hub_credential_unavailable',
          'A hub credential exists but the secrets master key is not configured.'
        );
      return secretsBox.decrypt(row.credential_ref);
    }
  };
}
