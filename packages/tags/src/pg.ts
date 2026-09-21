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
import { TagsError, newTagId, tagLabelKey, type Tag } from './types.js';

/**
 * PostgreSQL global-tag persistence, ported from the legacy
 * `tags/repository/postgres/repository.go`. All statements are constant,
 * parameterized SQL; ORDER BY comes from an allowlisted fragment map keyed by
 * `sort:order`, never from request text. Usage counts come from one aggregate
 * join per source, with the LEGACY counting semantics: one count per
 * referencing ROW (model / agent-catalog row), exact display-label equality
 * — no case folding, no trimming. The agent_catalog source mounts only while
 * that relation exists (the agent-platform projection is not released in
 * this repo yet), and a missing source is disclosed, never reported as zero.
 */

interface TagRow extends QueryResultRow {
  id: string;
  label: string;
  label_key: string;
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
  label: row.label,
  labelKey: row.label_key,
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

const SELECT_COLUMNS = `t.id, t.label, t.label_key, t.icon_key, t.avatar_url, t.badge,
    t.color_theme, t.color_hex, t.type, t.description, t.status, t.sort_order,
    t.created_at, t.updated_at`;

/** RETURNING lists cannot use the SELECT alias — bare column names. */
const RETURNING_COLUMNS = `id, label, label_key, icon_key, avatar_url, badge,
    color_theme, color_hex, type, description, status, sort_order,
    created_at, updated_at`;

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

/** Per-label usage from models, legacy usage-fragment-1 semantics:
 * count(*) FROM models WHERE NOT deleted AND (label = ANY(model_types) OR
 * label = ANY(model_features)). The counting unit is the MODEL ROW and the
 * match is EXACT display-label equality — no case folding, no trimming.
 * The unnest + count(DISTINCT id) shape preserves that in one aggregate:
 * duplicate array elements, or the same label in both columns, still count
 * the model exactly once. The relation is guaranteed by
 * migrations/0006_model_catalog.sql (same column names), so unlike
 * agent_catalog there is no existence probe — a missing models table is a
 * deployment error, never a silently degraded source. */
const MODELS_USAGE_SQL = `
  SELECT x.label AS key, count(DISTINCT x.model_id)::int AS n
  FROM (
    SELECT m.id AS model_id, unnest(m.model_types) AS label
      FROM models m WHERE NOT m.deleted
    UNION ALL
    SELECT m.id AS model_id, unnest(m.model_features) AS label
      FROM models m WHERE NOT m.deleted
  ) x
  GROUP BY 1`;

/** Per-label usage from agent catalog rows, legacy usage-fragment-2
 * semantics: count(*) FROM agent_catalog WHERE label = ANY(tags). The
 * counting unit is the CATALOG ROW — the legacy table has no deleted column
 * and the legacy fragment filters nothing; duplicate tags in one row count
 * it once. Mounted only while the relation exists (E01 owns its release). */
const AGENTS_USAGE_SQL = `
  SELECT x.label AS key, count(DISTINCT x.agent_id)::int AS n
  FROM (
    SELECT a.id AS agent_id, unnest(a.tags) AS label FROM agent_catalog a
  ) x
  GROUP BY 1`;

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
    // Legacy match: the tag's display label, exact equality.
    const joins = `
      LEFT JOIN (${MODELS_USAGE_SQL}) u ON u.key = t.label
      ${agentSource ? `LEFT JOIN (${AGENTS_USAGE_SQL}) a ON a.key = t.label` : ''}`;
    const filters = `
      ($1 = '' OR t.type = $1)
      AND ($2 = '' OR t.status = $2)
      AND (
        $3 = ''
        OR t.label ILIKE '%' || $3 || '%'
        OR t.badge ILIKE '%' || $3 || '%'
        OR t.type ILIKE '%' || $3 || '%'
        OR t.description ILIKE '%' || $3 || '%'
      )`;
    const fragment = ORDER_FRAGMENTS[`${query.sort}:${query.order}`]!;
    const from = `FROM global_tags t${joins} WHERE ${filters}`;
    const total = await this.pool.query<{ n: string }>(`SELECT count(*) AS n ${from}`, [
      query.type,
      query.status,
      query.search
    ]);
    const rows = await this.pool.query<TagRow>(
      `SELECT ${SELECT_COLUMNS}, ${usage} ${from} ORDER BY ${fragment} LIMIT $4 OFFSET $5`,
      [query.type, query.status, query.search, query.pageSize, query.offset]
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

  async listByLabelKeys(keys: readonly string[], tx?: TagsTx): Promise<Tag[]> {
    const result = await this.executor(tx).query<TagRow>(
      `SELECT ${SELECT_COLUMNS}
       FROM global_tags t
       WHERE t.status = 'active' AND t.label_key = ANY($1)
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
         (id, label, label_key, icon_key, avatar_url, badge, color_theme, color_hex,
          type, description, status, sort_order)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)
       ON CONFLICT (label_key) DO UPDATE SET
         label = EXCLUDED.label,
         icon_key = CASE WHEN EXCLUDED.icon_key = '' THEN global_tags.icon_key ELSE EXCLUDED.icon_key END,
         avatar_url = CASE WHEN EXCLUDED.avatar_url = '' THEN global_tags.avatar_url ELSE EXCLUDED.avatar_url END,
         badge = CASE WHEN EXCLUDED.badge = '' THEN global_tags.badge ELSE EXCLUDED.badge END,
         color_theme = CASE WHEN EXCLUDED.color_theme = 'system' THEN global_tags.color_theme ELSE EXCLUDED.color_theme END,
         color_hex = CASE WHEN EXCLUDED.color_hex = '' THEN global_tags.color_hex ELSE EXCLUDED.color_hex END,
         type = CASE WHEN EXCLUDED.type = 'general' THEN global_tags.type ELSE EXCLUDED.type END,
         description = CASE WHEN EXCLUDED.description = '' THEN global_tags.description ELSE EXCLUDED.description END,
         status = EXCLUDED.status,
         sort_order = CASE WHEN EXCLUDED.sort_order = 0 THEN global_tags.sort_order ELSE EXCLUDED.sort_order END,
         updated_at = now()
       RETURNING ${RETURNING_COLUMNS}`,
      [
        id,
        command.label,
        tagLabelKey(command.label),
        command.iconKey,
        command.avatarUrl,
        command.badge,
        command.colorTheme,
        command.colorHex,
        command.type,
        command.description,
        command.status,
        command.sortOrder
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
         label = COALESCE($1, label),
         label_key = COALESCE($2, label_key),
         icon_key = COALESCE($3, icon_key),
         avatar_url = COALESCE($4, avatar_url),
         badge = COALESCE($5, badge),
         color_theme = COALESCE($6, color_theme),
         color_hex = COALESCE($7, color_hex),
         type = COALESCE($8, type),
         description = COALESCE($9, description),
         status = COALESCE($10, status),
         sort_order = COALESCE($11, sort_order),
         updated_at = now()
       WHERE id = $12
       RETURNING ${RETURNING_COLUMNS}`,
        [
          command.label ?? null,
          command.label !== undefined ? tagLabelKey(command.label) : null,
          command.iconKey ?? null,
          command.avatarUrl ?? null,
          command.badge ?? null,
          command.colorTheme ?? null,
          command.colorHex ?? null,
          command.type ?? null,
          command.description ?? null,
          command.status ?? null,
          command.sortOrder ?? null,
          id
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

/**
 * Reference-count reader over the same aggregates as the store list: one call
 * resolves every requested label, with the same legacy semantics (exact
 * display-label match, one count per referencing row). The agents source
 * contributes only while agent_catalog exists; otherwise it is reported
 * unavailable, never as zero.
 */
export class PgTagUsageReader implements TagUsageReader {
  constructor(private readonly pool: Pool) {}

  async usageByLabels(labels: readonly string[]): Promise<TagUsageSnapshot> {
    if (labels.length === 0) {
      return { counts: new Map(), sources: [], unavailable: [] };
    }
    // Legacy match: exact display labels as supplied — no folding, no trim.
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
