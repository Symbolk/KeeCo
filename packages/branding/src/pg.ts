import type { Pool, PoolClient, QueryResult, QueryResultRow } from 'pg';
import type {
  BrandingAuditEntry,
  BrandingAuditWriter,
  BrandingHostResolver,
  BrandingStore,
  BrandingTransactor,
  BrandingTx,
  UpdateProfileCommand
} from './ports.js';
import { normalizeHostname } from './memory.js';
import {
  BrandingError,
  type Asset,
  type AssetMetadata,
  type AssetSlot,
  type Profile
} from './types.js';

/**
 * PostgreSQL Branding persistence, ported from the legacy
 * `branding/repository/postgres/repository.go` and re-scoped to host-attributed
 * rows (0091): profiles are keyed by host_id, assets by (host_id, slot).
 * All statements are constant, parameterized SQL. Transaction-aware methods
 * accept the opaque BrandingTx issued by PgBrandingTransactor so mutation and
 * audit commit on the same connection.
 *
 * Storage decision (P21a): asset bytes stay in the single-row `content` bytea,
 * exactly like the legacy schema. Slot policies bound assets at 512 KiB–5 MiB,
 * one row therefore carries metadata and bytes atomically — a failed replace
 * can never leave new metadata pointing at missing bytes, and there is no
 * second blob namespace to reconcile. The tenant-scoped artifacts blob store
 * is NOT reused: branding assets are platform-published, host-scoped objects,
 * and routing them through the tenant attachment path would blur its
 * authorization boundary.
 */

interface ProfileRow extends QueryResultRow {
  profile_key: string;
  company_name: string;
  company_short_name: string;
  product_name: string;
  product_short_name: string;
  login_card_subtitle: string;
  login_story_lines: unknown;
  admin_title: string;
  app_title: string;
  default_locale: string;
  theme_color: string;
  copyright_text: string;
  support_email: string;
  support_url: string;
  privacy_url: string;
  terms_url: string;
  icp_number: string;
  revision: string;
  updated_at: Date;
}

interface AssetRow extends QueryResultRow {
  slot: AssetSlot;
  content_type: string;
  content: Buffer;
  sha256: string;
  byte_size: number;
  revision: string;
  updated_at: Date;
}

const GET_PROFILE_SQL = `
  SELECT
    profile_key, company_name, company_short_name, product_name, product_short_name,
    login_card_subtitle, login_story_lines, admin_title, app_title, default_locale,
    theme_color, copyright_text, support_email, support_url, privacy_url, terms_url,
    icp_number, revision, updated_at
  FROM platform_branding_profiles
  WHERE host_id = $1`;

const UPDATE_PROFILE_SQL = `
  UPDATE platform_branding_profiles
  SET company_name = $2,
      company_short_name = $3,
      product_name = $4,
      product_short_name = $5,
      login_card_subtitle = $6,
      login_story_lines = $7,
      admin_title = $8,
      app_title = $9,
      default_locale = $10,
      theme_color = $11,
      copyright_text = $12,
      support_email = $13,
      support_url = $14,
      privacy_url = $15,
      terms_url = $16,
      icp_number = $17,
      revision = revision + 1,
      updated_by = $18,
      updated_at = now()
  WHERE host_id = $1
  RETURNING
    profile_key, company_name, company_short_name, product_name, product_short_name,
    login_card_subtitle, login_story_lines, admin_title, app_title, default_locale,
    theme_color, copyright_text, support_email, support_url, privacy_url, terms_url,
    icp_number, revision, updated_at`;

const GET_ASSET_SQL = `
  SELECT slot, content_type, content, sha256, byte_size, revision, updated_at
  FROM platform_branding_assets
  WHERE host_id = $1 AND slot = $2`;

const PUT_ASSET_SQL = `
  INSERT INTO platform_branding_assets
    (host_id, slot, content_type, content, sha256, byte_size, revision, updated_by)
  VALUES ($1, $2, $3, $4, $5, $6, 1, $7)
  ON CONFLICT (host_id, slot) DO UPDATE SET
    content_type = EXCLUDED.content_type,
    content = EXCLUDED.content,
    sha256 = EXCLUDED.sha256,
    byte_size = EXCLUDED.byte_size,
    revision = platform_branding_assets.revision + 1,
    updated_by = EXCLUDED.updated_by,
    updated_at = now()
  RETURNING slot, content_type, byte_size, revision, updated_at`;

const DELETE_ASSET_SQL = `DELETE FROM platform_branding_assets WHERE host_id = $1 AND slot = $2`;

const LIST_ASSET_METADATA_SQL = `
  SELECT slot, content_type, byte_size, revision, updated_at
  FROM platform_branding_assets
  WHERE host_id = $1
  ORDER BY slot`;

const RESOLVE_HOST_BY_HOSTNAME_SQL = `SELECT id FROM platform_login_hosts WHERE hostname = $1`;
const DEFAULT_HOST_SQL = `SELECT id FROM platform_login_hosts WHERE is_default LIMIT 1`;

const notFound = (code: 'branding_profile_not_found' | 'branding_asset_not_found'): BrandingError =>
  new BrandingError(
    'not_found',
    code,
    code === 'branding_profile_not_found'
      ? 'Branding profile not found.'
      : 'Branding asset not found.'
  );

/** Foreign-key violation on the login-host reference mirrors the in-memory
 * store's known-host check: an asset may only land on a real host. */
function mapHostForeignKey(error: unknown): never {
  if (
    typeof error === 'object' &&
    error !== null &&
    (error as { code?: unknown }).code === '23503'
  ) {
    throw new BrandingError(
      'conflict',
      'branding_host_unavailable',
      'Branding host does not exist.'
    );
  }
  throw error;
}

/** Concrete transaction handle carrying the checked-out client. */
export interface PgBrandingTx extends BrandingTx {
  readonly client: PoolClient;
}

/** Pool or transaction client, narrowed to the constant-SQL call shape used
 * here; the row type is fixed by the statement each caller passes. */
interface Executor {
  query<R extends QueryResultRow>(sql: string, values: readonly unknown[]): Promise<QueryResult<R>>;
}

export class PgBrandingStore implements BrandingStore {
  constructor(private readonly pool: Pool) {}

  private executor(tx?: BrandingTx): Executor {
    if (tx === undefined) return this.pool;
    if (!('client' in tx)) throw new Error('foreign transaction handle passed to PgBrandingStore');
    return (tx as PgBrandingTx).client;
  }

  async getProfile(hostId: string, tx?: BrandingTx): Promise<Profile> {
    const result = await this.executor(tx).query<ProfileRow>(GET_PROFILE_SQL, [hostId]);
    const row = result.rows[0];
    if (!row) throw notFound('branding_profile_not_found');
    return await this.withAssetMetadata(row, hostId, tx);
  }

  async updateProfile(
    hostId: string,
    command: UpdateProfileCommand,
    actorId: string,
    tx?: BrandingTx
  ): Promise<Profile> {
    const result = await this.executor(tx).query<ProfileRow>(UPDATE_PROFILE_SQL, [
      hostId,
      command.companyName,
      command.companyShortName,
      command.productName,
      command.productShortName,
      command.loginCardSubtitle,
      // jsonb column (legacy 0060 contract): the JSON text IS the wire format.
      JSON.stringify(command.loginStoryLines),
      command.adminTitle,
      command.appTitle,
      command.defaultLocale,
      command.themeColor,
      command.copyrightText,
      command.supportEmail,
      command.supportUrl,
      command.privacyUrl,
      command.termsUrl,
      command.icpNumber,
      actorId.trim() === '' ? null : actorId
    ]);
    const row = result.rows[0];
    if (!row) throw notFound('branding_profile_not_found');
    return await this.withAssetMetadata(row, hostId, tx);
  }

  async getAsset(hostId: string, slot: AssetSlot, tx?: BrandingTx): Promise<Asset> {
    const result = await this.executor(tx).query<AssetRow>(GET_ASSET_SQL, [hostId, slot]);
    const row = result.rows[0];
    if (!row) throw notFound('branding_asset_not_found');
    return {
      slot: row.slot,
      contentType: row.content_type,
      content: new Uint8Array(row.content),
      sha256: row.sha256,
      byteSize: Number(row.byte_size),
      revision: Number(row.revision),
      updatedAt: row.updated_at
    };
  }

  async putAsset(
    hostId: string,
    asset: Asset,
    actorId: string,
    tx?: BrandingTx
  ): Promise<AssetMetadata> {
    const result = await this.executor(tx)
      .query<AssetRow>(PUT_ASSET_SQL, [
        hostId,
        asset.slot,
        asset.contentType,
        Buffer.from(asset.content),
        asset.sha256,
        asset.byteSize,
        actorId.trim() === '' ? null : actorId
      ])
      .catch(mapHostForeignKey);
    const row = result.rows[0]!;
    return {
      slot: row.slot,
      contentType: row.content_type,
      byteSize: Number(row.byte_size),
      revision: Number(row.revision),
      updatedAt: row.updated_at
    };
  }

  async deleteAsset(hostId: string, slot: AssetSlot, tx?: BrandingTx): Promise<void> {
    const result = await this.executor(tx).query(DELETE_ASSET_SQL, [hostId, slot]);
    if (result.rowCount === 0) throw notFound('branding_asset_not_found');
  }

  private async withAssetMetadata(
    row: ProfileRow,
    hostId: string,
    tx?: BrandingTx
  ): Promise<Profile> {
    // login_story_lines is jsonb (the legacy 0060 contract): the driver hands
    // back the parsed value, so anything but a string array is corruption.
    const lines: unknown = row.login_story_lines;
    if (!Array.isArray(lines) || lines.some((line) => typeof line !== 'string')) {
      throw new BrandingError(
        'internal',
        'branding_unavailable',
        'stored branding profile is corrupt'
      );
    }
    const assets: Partial<Record<AssetSlot, AssetMetadata>> = {};
    const meta = await this.executor(tx).query<AssetRow>(LIST_ASSET_METADATA_SQL, [hostId]);
    for (const assetRow of meta.rows) {
      assets[assetRow.slot] = {
        slot: assetRow.slot,
        contentType: assetRow.content_type,
        byteSize: Number(assetRow.byte_size),
        revision: Number(assetRow.revision),
        updatedAt: assetRow.updated_at
      };
    }
    return {
      profileKey: row.profile_key,
      companyName: row.company_name,
      companyShortName: row.company_short_name,
      productName: row.product_name,
      productShortName: row.product_short_name,
      loginCardSubtitle: row.login_card_subtitle,
      loginStoryLines: lines,
      adminTitle: row.admin_title,
      appTitle: row.app_title,
      defaultLocale: row.default_locale,
      themeColor: row.theme_color,
      copyrightText: row.copyright_text,
      supportEmail: row.support_email,
      supportUrl: row.support_url,
      privacyUrl: row.privacy_url,
      termsUrl: row.terms_url,
      icpNumber: row.icp_number,
      revision: Number(row.revision),
      assets,
      updatedAt: row.updated_at
    };
  }
}

export class PgBrandingTransactor implements BrandingTransactor {
  constructor(private readonly pool: Pool) {}

  async within<T>(work: (tx: BrandingTx) => Promise<T>): Promise<T> {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      const result = await work({ brandingTx: 'branding-tx', client } as PgBrandingTx);
      await client.query('COMMIT');
      return result;
    } catch (error) {
      try {
        await client.query('ROLLBACK');
      } catch {
        // Connection is being discarded; the original failure is the answer.
      }
      throw error;
    } finally {
      client.release();
    }
  }
}

/**
 * Persistent, transactional audit log: every record inserts on the same
 * client as the domain mutation, so a rolled-back mutation leaves no
 * success audit. Monitor stays a diagnostics surface and never feeds this.
 */
export class PgBrandingAuditWriter implements BrandingAuditWriter {
  constructor(private readonly pool: Pool) {}

  async record(entry: BrandingAuditEntry, tx?: BrandingTx): Promise<void> {
    const executor: Executor =
      tx !== undefined && 'client' in tx ? (tx as PgBrandingTx).client : this.pool;
    await executor.query(
      `INSERT INTO branding_audit_log
         (tenant_id, actor_user_id, action, resource_type, resource_id, ip_address, user_agent, payload, created_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
      [
        entry.tenantId,
        entry.actorUserId,
        entry.action,
        entry.resourceType,
        entry.resourceId,
        entry.ipAddress,
        entry.userAgent,
        JSON.stringify(entry.payload),
        entry.at
      ]
    );
  }
}

/**
 * Host resolution against the identity-owned platform_login_hosts table
 * (legacy 0091 shape). Do not mount until the identity workstream ships that
 * table: pointing this at a missing relation is a dependency failure, and no
 * branding-side fallback authority is provided as a substitute.
 */
export class PgBrandingHostResolver implements BrandingHostResolver {
  constructor(private readonly pool: Pool) {}

  async resolveHost(hostname: string): Promise<{ hostId: string }> {
    const normalized = normalizeHostname(hostname);
    if (normalized !== '') {
      const byName = await this.pool.query<{ id: string }>(RESOLVE_HOST_BY_HOSTNAME_SQL, [
        normalized
      ]);
      if (byName.rows[0]) return { hostId: byName.rows[0].id };
    }
    const fallback = await this.pool.query<{ id: string }>(DEFAULT_HOST_SQL);
    const row = fallback.rows[0];
    if (!row) {
      throw new BrandingError(
        'unavailable',
        'branding_host_unavailable',
        'No default login host is configured.'
      );
    }
    return { hostId: row.id };
  }
}
