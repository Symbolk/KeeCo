import type { Pool, QueryResultRow } from 'pg';
import { ChannelError, type ChannelProvider } from './types.js';

/**
 * Channel credentials plane (P19 batch 34). Provider integration secrets
 * live in the database (migration 0070), one row per (tenant, provider).
 * The webhook ingress carries no tenant context before identity binding, so
 * the decoder resolves the single unambiguous row for a provider:
 *
 *  - zero rows → null → the adapter throws channel_event_credentials (503
 *    channel_event_unavailable) — "not configured" stays honest;
 *  - more than one row → ChannelError channel_event_credentials — an
 *    ambiguous match is never guessed.
 */

export interface ChannelCredentialsView {
  readonly tenantId: string;
  readonly provider: ChannelProvider;
  readonly appId: string;
  readonly botOpenId: string;
  readonly encryptKey: string;
}

export interface ChannelCredentialsReader {
  /** Null when no row exists; throws ChannelError when ambiguous. */
  resolve(provider: ChannelProvider): Promise<ChannelCredentialsView | null>;
}

interface CredentialsRow extends QueryResultRow {
  tenant_id: string;
  provider: string;
  app_id: string;
  bot_open_id: string;
  encrypt_key: string;
}

export class PgChannelCredentialsReader implements ChannelCredentialsReader {
  constructor(private readonly pool: Pool) {}

  async resolve(provider: ChannelProvider): Promise<ChannelCredentialsView | null> {
    const result = await this.pool.query<CredentialsRow>(
      `SELECT tenant_id, provider, app_id, bot_open_id, encrypt_key
         FROM channel_credentials WHERE provider = $1 ORDER BY tenant_id`,
      [provider]
    );
    if (result.rows.length === 0) return null;
    if (result.rows.length > 1)
      throw new ChannelError(
        'channel_event_credentials',
        'Channel credentials are ambiguous for this provider.'
      );
    const row = result.rows[0]!;
    return {
      tenantId: row['tenant_id'],
      provider: row['provider'] as ChannelProvider,
      appId: row['app_id'],
      botOpenId: row['bot_open_id'],
      encryptKey: row['encrypt_key']
    };
  }
}
