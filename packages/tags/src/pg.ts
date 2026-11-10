import type { AssetI18n } from '@keeco/contracts';
import { randomBytes } from 'node:crypto';
import type { Pool, PoolClient, QueryResult, QueryResultRow } from 'pg';
import type {
  CreateCommand,
  ListQuery,
  ListResult,
  TagUsageReader,
  TagUsageSnapshot,
  TagUsageSource,
  TagStore,
  TagsAuditEntry,
  TagsAuditWriter,
  TagsTransactor,
  TagsTx,
  UpdateCommand
} from './ports.js';
import { TagsError, newTagId, type Tag } from './types.js';

/** PostgreSQL tag persistence. Names are bilingual metadata; references use tag IDs. */

interface TagRow extends QueryResultRow {
  i18n?: AssetI18n | undefined;
  id: string;
  label: string;
  icon_key: string;
  avatar_url: string;
  badge: string;
  color_theme: string;
  color_hex: string;
  type: string;
  description: string;
  status: Tag['status'];
  sort_order: number;
  usage_count: number;
  created_at: Date;
  updated_at: Date;
}

/** Pool or transaction client, narrowed to the constant-SQL call shape used
 * here; the row type is fixed by the statement each caller passes. */
interface Executor {
  query<R extends QueryResultRow>(sql: string, values: readonly unknown[]): Promise<QueryResult<R>>;
}

/** Concrete transaction handle carrying the checked-out client. */
export interface PgTagsTx extends TagsTx {
  readonly client: PoolClient;
}

const toTag = (row: TagRow): Tag => ({
  id: row.id,
  i18n: row.i18n,
  label: row.label,
  iconKey: row.icon_key,
  avatarUrl: row.avatar_url,
  badge: row.badge,
  colorTheme: row.color_theme,
  colorHex: row.color_hex,
  type: row.type,
  description: row.description,
  status: row.status,
  sortOrder: row.sort_order,
  usageCount: Number(row.usage_count ?? 0),
  createdAt: row.created_at,
  updatedAt: row.updated_at
});

const tagNotFound = (): TagsError =>
  new TagsError('not_found', 'tag_not_found', 'Tag does not exist.');
const tagConflict = (): TagsError =>
  new TagsError('conflict', 'tag_conflict', 'Tag already exists.');

const SELECT_COLUMNS = `t.id, t.label, t.icon_key, t.avatar_url, t.badge,
    t.color_theme, t.color_hex, t.type, t.description, t.status, t.sort_order,
    t.created_at, t.updated_at, t.i18n`;

/** RETURNING lists cannot use the SELECT alias — bare column names. */
const RETURNING_COLUMNS = `id, label, icon_key, avatar_url, badge,
    color_theme, color_hex, type, description, status, sort_order,
    created_at, updated_at, i18n`;

/** Legacy orderFragments: both directions per sort key, label always the
 * ascending tiebreak. Keys are internal — transport never passes SQL here. */
const ORDER_FRAGMENTS: Record<string, string> = {
  'sort_order:asc': 't.sort_order ASC, t.label ASC',
  'sort_order:desc': 't.sort_order DESC, t.label ASC',
  'label:asc': 't.label ASC',
  'label:desc': 't.label DESC',
  'type:asc': 't.type ASC, t.label ASC',
  'type:desc': 't.type DESC, t.label ASC',
  'status:asc': 't.status ASC, t.label ASC',
  'status:desc': 't.status DESC, t.label ASC',
  'usage_count:asc': 'usage_count ASC, t.label ASC',
  'usage_count:desc': 'usage_count DESC, t.label ASC',
  'updated_at:asc': 't.updated_at ASC, t.label ASC',
  'updated_at:desc': 't.updated_at DESC, t.label ASC'
};

/** Count distinct references by ID, independent of display language. */
const MODELS_USAGE_SQL = `SELECT l.tag_id AS key, count(DISTINCT l.asset_id)::int AS n FROM asset_tag_links l JOIN models m ON m.id=l.asset_id AND NOT m.deleted WHERE l.asset_kind='model' GROUP BY l.tag_id`;

/** Agent reference counts use the same authoritative tag IDs. */
const AGENTS_USAGE_SQL = `SELECT l.tag_id AS key, count(DISTINCT l.asset_id)::int AS n FROM asset_tag_links l JOIN agent_catalog a ON a.id=l.asset_id WHERE l.asset_kind='agent' GROUP BY l.tag_id`;

export class PgTagStore implements TagStore {
  constructor(private readonly pool: Pool) {}

  private executor(tx?: TagsTx): Executor {
    if (tx === undefined) return this.pool;
    if (!('client' in tx)) throw new Error('foreign transaction handle passed to PgTagStore');
    return (tx as PgTagsTx).client;
  }

  async list(query: ListQuery): Promise<ListResult> {
    const agentSource = await this.agentCatalogExists();
    // One usage aggregate (hash) join per source actually mounted. The usage
    // expression must reference ONLY joined aliases — with agent_catalog
    // absent (today's production schema) referencing a.n is a 42P01, so the
    // models-only branch drops the term AND discloses the missing source.
    const usage = agentSource
      ? `COALESCE(u.n, 0) + COALESCE(a.n, 0) AS usage_count`
      : `COALESCE(u.n, 0) AS usage_count`;
    // Reference identity is independent of translated labels.
    const joins = `
      LEFT JOIN (${MODELS_USAGE_SQL}) u ON u.key = t.id
      ${agentSource ? `LEFT JOIN (${AGENTS_USAGE_SQL}) a ON a.key = t.id` : ''}`;
    const filters = `
      ($1 = '' OR t.type = $1)
      AND ($2 = '' OR t.status = $2)
      AND ($4 = '' OR t.id::text = $4)
      AND (
        $3 = ''
        OR t.label::text ILIKE '%' || $3 || '%'
        OR t.badge ILIKE '%' || $3 || '%'
        OR t.type ILIKE '%' || $3 || '%'
        OR t.description::text ILIKE '%' || $3 || '%'
        OR t.i18n::text ILIKE '%' || $3 || '%'
      )`;
    const fragment = ORDER_FRAGMENTS[`${query.sort}:${query.order}`]!;
    const from = `FROM global_tags t${joins} WHERE ${filters}`;
    const total = await this.pool.query<{ n: string }>(`SELECT count(*) AS n ${from}`, [
      query.type,
      query.status,
      query.search,
      query.id ?? ''
    ]);
    const rows = await this.pool.query<TagRow>(
      `SELECT ${SELECT_COLUMNS}, ${usage} ${from} ORDER BY ${fragment} LIMIT $5 OFFSET $6`,
      [query.type, query.status, query.search, query.id ?? '', query.pageSize, query.offset]
    );
    return {
      items: rows.rows.map(toTag),
      total: Number(total.rows[0]!.n),
      // The models source is guaranteed by migrations/0006_model_catalog.sql
      // (no probe, no degraded zero); the agents projection is readable only
      // once agent_catalog lands (E01 owns its release).
      ...(agentSource ? {} : { usageUnavailable: ['agents'] as TagUsageSource[] })
    };
  }

  async listByIds(keys: readonly string[], tx?: TagsTx): Promise<Tag[]> {
    const result = await this.executor(tx).query<TagRow>(
      `SELECT ${SELECT_COLUMNS}
       FROM global_tags t
       WHERE t.status = 'active' AND t.id = ANY($1)
       ORDER BY t.sort_order ASC, t.label ASC`,
      [[...keys]]
    );
    return result.rows.map(toTag);
  }

  async create(command: CreateCommand, tx?: TagsTx): Promise<Tag> {
    const id = newTagId(randomBytes);
    // Legacy createSQL: merge-upsert where empty/default fields keep the
    // stored detail and everything else (label, status) is taken as sent.
    const result = await this.executor(tx).query<TagRow>(
      `INSERT INTO global_tags
         (id, label, icon_key, avatar_url, badge, color_theme, color_hex,
          type, description, status, sort_order, i18n)
       VALUES ($1, $2::jsonb, $3, $4, $5, $6, $7, $8, $9::jsonb, $10, $11, $12::jsonb)
       RETURNING ${RETURNING_COLUMNS}`,
      [
        id,
        JSON.stringify(command.label),
        command.iconKey,
        command.avatarUrl,
        command.badge,
        command.colorTheme,
        command.colorHex,
        command.type,
        JSON.stringify(command.description),
        command.status,
        command.sortOrder,
        JSON.stringify(command.i18n ?? { defaultLocale: 'zh-CN', translations: {} })
      ]
    );
    // RETURNING always yields the inserted or merged row.
    const row = result.rows[0]!;
    return toTag({ ...row, usage_count: 0 });
  }

  async update(id: string, command: UpdateCommand, tx?: TagsTx): Promise<Tag> {
    // COALESCE partial update: a null parameter means "not sent".
    const result = await this.executor(tx)
      .query<TagRow>(
        `UPDATE global_tags SET
         label = COALESCE($1::jsonb, label),
         icon_key = COALESCE($2, icon_key),
         avatar_url = COALESCE($3, avatar_url),
         badge = COALESCE($4, badge),
         color_theme = COALESCE($5, color_theme),
         color_hex = COALESCE($6, color_hex),
         type = COALESCE($7, type),
         description = COALESCE($8::jsonb, description),
         status = COALESCE($9, status),
         sort_order = COALESCE($10, sort_order),
         i18n = keeco_merge_asset_i18n(i18n, $12::jsonb),
         updated_at = now()
       WHERE id = $11
       RETURNING ${RETURNING_COLUMNS}`,
        [
          command.label === undefined ? null : JSON.stringify(command.label),
          command.iconKey ?? null,
          command.avatarUrl ?? null,
          command.badge ?? null,
          command.colorTheme ?? null,
          command.colorHex ?? null,
          command.type ?? null,
          command.description === undefined ? null : JSON.stringify(command.description),
          command.status ?? null,
          command.sortOrder ?? null,
          id,
          command.i18n ? JSON.stringify(command.i18n) : null
        ]
      )
      .catch(mapUniqueViolation);
    const row = result.rows[0];
    if (!row) throw tagNotFound();
    return toTag({ ...row, usage_count: 0 });
  }

  async delete(id: string, tx?: TagsTx): Promise<void> {
    const result = await this.executor(tx).query(
      'DELETE FROM global_tags WHERE id = $1 RETURNING id',
      [id]
    );
    if (result.rowCount === 0) throw tagNotFound();
  }

  private async agentCatalogExists(): Promise<boolean> {
    const probe = await this.pool.query<{ present: boolean }>(
      `SELECT to_regclass('agent_catalog') IS NOT NULL AS present`
    );
    return probe.rows[0]?.present === true;
  }
}

/** Unique-violation on the label key is the legacy tag_conflict; the database
 * is the adjudicator for concurrent same-label writes. */
function mapUniqueViolation(error: unknown): never {
  if (
    typeof error === 'object' &&
    error !== null &&
    (error as { code?: unknown }).code === '23505'
  ) {
    throw tagConflict();
  }
  throw error;
}

export class PgTagsTransactor implements TagsTransactor {
  constructor(private readonly pool: Pool) {}

  async within<T>(work: (tx: TagsTx) => Promise<T>): Promise<T> {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      const result = await work({ tagsTx: 'tags-tx', client } as PgTagsTx);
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
 * client as the domain mutation, so a rolled-back mutation leaves no success
 * audit.
 */
export class PgTagsAuditWriter implements TagsAuditWriter {
  constructor(private readonly pool: Pool) {}

  async record(entry: TagsAuditEntry, tx?: TagsTx): Promise<void> {
    const executor: Executor =
      tx !== undefined && 'client' in tx ? (tx as PgTagsTx).client : this.pool;
    await executor.query(
      `INSERT INTO tags_audit_log
         (tenant_id, actor_user_id, action, resource_id, payload, created_at)
       VALUES ($1, $2, $3, $4, $5, $6)`,
      [
        entry.tenantId,
        entry.actorUserId,
        entry.action,
        entry.resourceId,
        JSON.stringify(entry.payload),
        entry.at
      ]
    );
  }
}

/** Reference-count reader over migrated ID associations. */
export class PgTagUsageReader implements TagUsageReader {
  constructor(private readonly pool: Pool) {}

  async usageByIds(labels: readonly string[]): Promise<TagUsageSnapshot> {
    if (labels.length === 0) {
      return { counts: new Map(), sources: [], unavailable: [] };
    }
    // IDs are compared exactly.
    const exact = [...labels];
    const counts = new Map<string, number>();
    const sources: TagUsageSource[] = ['models'];
    const unavailable: TagUsageSource[] = [];

    const models = await this.pool.query<{ key: string; n: number }>(
      `SELECT key, sum(n)::int AS n FROM (${MODELS_USAGE_SQL}) m
       WHERE m.key = ANY($1) GROUP BY key`,
      [exact]
    );
    for (const row of models.rows) counts.set(row.key, Number(row.n));

    const probe = await this.pool.query<{ present: boolean }>(
      `SELECT to_regclass('agent_catalog') IS NOT NULL AS present`
    );
    if (probe.rows[0]?.present === true) {
      sources.push('agents');
      const agents = await this.pool.query<{ key: string; n: number }>(
        `SELECT key, sum(n)::int AS n FROM (${AGENTS_USAGE_SQL}) a
         WHERE a.key = ANY($1) GROUP BY key`,
        [exact]
      );
      for (const row of agents.rows) {
        counts.set(row.key, (counts.get(row.key) ?? 0) + Number(row.n));
      }
    } else {
      unavailable.push('agents');
    }

    // The aggregate keys ARE the caller-supplied labels (exact match); copy
    // them through so the snapshot contract stays explicit.
    const byLabel = new Map<string, number>();
    for (const label of exact) {
      if (counts.has(label)) byLabel.set(label, counts.get(label)!);
    }
    return { counts: byLabel, sources, unavailable };
  }
}
