/**
 * PostgreSQL memory-workbench store (P16 batch 5), ported from the legacy Go
 * `memoryworkbench/repository/postgres/store.go`. The item body is stored as
 * a JSON document with the legacy Go field names (capitalized), so migrated
 * rows and the keyword-search projection (`content->>'Title'` etc.) keep
 * working byte-for-byte; the bookkeeping columns (digest, batch, revision,
 * plugin status, updated_at, latest_push) remain authoritative.
 */
import type { Pool, PoolClient } from 'pg';
import { MemoryWorkbenchError } from './types.js';
import type { MemoryItemQueryFilter, MemoryPushAttempt, MemoryWorkbenchItem } from './types.js';
import type { MemoryWorkbenchStore } from './ports.js';

const ITEM_COLUMNS =
  'content,content_digest,import_batch_id,revision,plugin_status,updated_at,latest_push';

interface ItemRow {
  content: string | Record<string, unknown>;
  content_digest: string;
  import_batch_id: string;
  revision: string | number;
  plugin_status: string;
  updated_at: Date;
  latest_push: string | Record<string, unknown> | null;
}

/** Legacy json.Marshal(domain.MemoryItem) shape (capitalized Go field
 * names; bookkeeping fields are placeholders overridden by the columns). */
function toContentJSON(item: MemoryWorkbenchItem): string {
  return JSON.stringify({
    ID: item.id,
    OccurredAt: item.occurredAt ? item.occurredAt.toISOString() : null,
    Title: item.title,
    Summary: item.summary,
    Source: item.source,
    Kind: item.kind,
    SessionID: item.sessionId,
    SourcePath: item.sourcePath,
    RawMarkdown: item.rawMarkdown,
    Links: item.links.map((link) => ({ To: link.to, Rel: link.rel })),
    PluginStatus: item.pluginStatus,
    SourceChannel: item.sourceChannel,
    AttachmentCount: item.attachmentCount,
    TrajectoryCount: item.trajectoryCount,
    Revision: item.revision,
    UpdatedAt: item.updatedAt.toISOString(),
    ContentDigest: item.contentDigest,
    ImportBatchID: item.importBatchId,
    LatestPush: item.latestPush ? toAttemptJSON(item.latestPush) : null
  });
}

function toAttemptJSON(attempt: MemoryPushAttempt): Record<string, unknown> {
  return {
    ID: attempt.id,
    ItemID: attempt.itemId,
    PluginID: attempt.pluginId,
    Status: attempt.status,
    SessionID: attempt.sessionId,
    Error: attempt.error,
    StartedAt: attempt.startedAt.toISOString(),
    FinishedAt: attempt.finishedAt ? attempt.finishedAt.toISOString() : null
  };
}

function parseJSON(value: string | Record<string, unknown>): Record<string, unknown> {
  return typeof value === 'string' ? (JSON.parse(value) as Record<string, unknown>) : value;
}

function toAttempt(raw: Record<string, unknown>): MemoryPushAttempt {
  return {
    id: String(raw['ID'] ?? ''),
    itemId: String(raw['ItemID'] ?? ''),
    pluginId: String(raw['PluginID'] ?? ''),
    status: String(raw['Status'] ?? ''),
    sessionId: String(raw['SessionID'] ?? ''),
    error: String(raw['Error'] ?? ''),
    startedAt: new Date(String(raw['StartedAt'] ?? 0)),
    finishedAt: raw['FinishedAt'] ? new Date(String(raw['FinishedAt'])) : null
  };
}

function toItem(row: ItemRow): MemoryWorkbenchItem {
  const content = parseJSON(row.content);
  const rawLinks = Array.isArray(content['Links']) ? content['Links'] : [];
  const occurredRaw = content['OccurredAt'];
  return {
    id: String(content['ID'] ?? ''),
    occurredAt:
      occurredRaw === null || occurredRaw === undefined ? null : new Date(String(occurredRaw)),
    title: String(content['Title'] ?? ''),
    summary: String(content['Summary'] ?? ''),
    source: String(content['Source'] ?? ''),
    kind: String(content['Kind'] ?? ''),
    sessionId: String(content['SessionID'] ?? ''),
    sourcePath: String(content['SourcePath'] ?? ''),
    rawMarkdown: String(content['RawMarkdown'] ?? ''),
    links: rawLinks.map((link) => {
      const record = link as Record<string, unknown>;
      return { to: String(record['To'] ?? ''), rel: String(record['Rel'] ?? '') };
    }),
    pluginStatus: row.plugin_status,
    sourceChannel: String(content['SourceChannel'] ?? ''),
    attachmentCount: Number(content['AttachmentCount'] ?? 0),
    trajectoryCount: Number(content['TrajectoryCount'] ?? 0),
    revision: Number(row.revision),
    updatedAt: row.updated_at,
    contentDigest: row.content_digest,
    importBatchId: row.import_batch_id,
    latestPush: row.latest_push ? toAttempt(parseJSON(row.latest_push)) : null
  };
}

/** Legacy storageError mapping. */
function mapError(error: unknown): never {
  if (error instanceof MemoryWorkbenchError) throw error;
  throw new MemoryWorkbenchError(
    'memory_workbench_storage_unavailable',
    'Memory workbench storage unavailable.',
    { cause: error }
  );
}

export class PgMemoryWorkbenchStore implements MemoryWorkbenchStore {
  constructor(private readonly pool: Pool) {}

  async put(
    tenantId: string,
    userId: string,
    items: MemoryWorkbenchItem[]
  ): Promise<MemoryWorkbenchItem[]> {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      const result: MemoryWorkbenchItem[] = [];
      for (const item of items) {
        await client.query(
          `INSERT INTO memory_workbench_items(tenant_id,user_id,item_id,content,content_digest,import_batch_id,revision,plugin_status,source,kind,occurred_at,updated_at)
           VALUES($1,$2,$3,$4,$5,$6,1,'none',$7,$8,$9,$10) ON CONFLICT(tenant_id,user_id,item_id) DO NOTHING`,
          [
            tenantId,
            userId,
            item.id,
            toContentJSON(item),
            item.contentDigest,
            item.importBatchId,
            item.source,
            item.kind,
            item.occurredAt,
            new Date()
          ]
        );
        const stored = await client.query<ItemRow>(
          `SELECT ${ITEM_COLUMNS} FROM memory_workbench_items
           WHERE tenant_id=$1 AND user_id=$2 AND item_id=$3 FOR UPDATE`,
          [tenantId, userId, item.id]
        );
        const row = stored.rows[0];
        if (!row) {
          throw new MemoryWorkbenchError(
            'memory_workbench_item_not_found',
            'Memory item was not found.'
          );
        }
        const record = toItem(row);
        if (record.contentDigest !== item.contentDigest) {
          throw new MemoryWorkbenchError(
            'memory_workbench_conflict',
            'Memory content or synchronization revision conflicts.'
          );
        }
        result.push(record);
      }
      await client.query('COMMIT');
      return result;
    } catch (error) {
      await client.query('ROLLBACK').catch(() => undefined);
      mapError(error);
    } finally {
      client.release();
    }
  }

  async get(tenantId: string, userId: string, id: string): Promise<MemoryWorkbenchItem> {
    const result = await this.pool.query<ItemRow>(
      `SELECT ${ITEM_COLUMNS} FROM memory_workbench_items WHERE tenant_id=$1 AND user_id=$2 AND item_id=$3`,
      [tenantId, userId, id]
    );
    const row = result.rows[0];
    if (!row) {
      throw new MemoryWorkbenchError(
        'memory_workbench_item_not_found',
        'Memory item was not found.'
      );
    }
    return toItem(row);
  }

  async list(
    tenantId: string,
    userId: string,
    filter: MemoryItemQueryFilter
  ): Promise<MemoryWorkbenchItem[]> {
    const result = await this.pool.query<ItemRow>(
      `SELECT ${ITEM_COLUMNS} FROM memory_workbench_items
       WHERE tenant_id=$1 AND user_id=$2 AND ($3='' OR source=$3) AND ($4='' OR kind=$4)
       AND ($5='' OR plugin_status=$5)
       AND ($6='' OR strpos(lower(COALESCE(content->>'Title','') || E'\\n' || COALESCE(content->>'Summary','') || E'\\n' || COALESCE(content->>'RawMarkdown','')),lower($6))>0)
       AND ($7::timestamptz IS NULL OR occurred_at >= $7) AND ($8::timestamptz IS NULL OR occurred_at <= $8)
       ORDER BY occurred_at DESC NULLS LAST,item_id`,
      [
        tenantId,
        userId,
        filter.source,
        filter.kind,
        filter.pluginStatus,
        filter.keyword.trim(),
        filter.from,
        filter.to
      ]
    );
    return result.rows.map(toItem);
  }

  async beginPush(
    tenantId: string,
    userId: string,
    attempt: MemoryPushAttempt
  ): Promise<{ attempt: MemoryPushAttempt; invoke: boolean }> {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      const item = await client.query(
        `SELECT 1 FROM memory_workbench_items WHERE tenant_id=$1 AND user_id=$2 AND item_id=$3 FOR UPDATE`,
        [tenantId, userId, attempt.itemId]
      );
      if (item.rows.length === 0) {
        throw new MemoryWorkbenchError(
          'memory_workbench_item_not_found',
          'Memory item was not found.'
        );
      }
      const existing = await client.query<{ result: string | Record<string, unknown> }>(
        `SELECT result FROM memory_workbench_push_attempts WHERE tenant_id=$1 AND user_id=$2 AND item_id=$3 AND plugin_id=$4`,
        [tenantId, userId, attempt.itemId, attempt.pluginId]
      );
      const existingRow = existing.rows[0];
      if (existingRow) {
        await client.query('COMMIT');
        return { attempt: toAttempt(parseJSON(existingRow.result)), invoke: false };
      }
      const body = toAttemptJSON(attempt);
      await client.query(
        `INSERT INTO memory_workbench_push_attempts(tenant_id,user_id,item_id,plugin_id,attempt_id,status,result)
         VALUES($1,$2,$3,$4,$5,'pending',$6)`,
        [tenantId, userId, attempt.itemId, attempt.pluginId, attempt.id, JSON.stringify(body)]
      );
      await client.query(
        `UPDATE memory_workbench_items SET plugin_status='pending',latest_push=$4,revision=revision+1,updated_at=$5
         WHERE tenant_id=$1 AND user_id=$2 AND item_id=$3`,
        [tenantId, userId, attempt.itemId, JSON.stringify(body), attempt.startedAt]
      );
      await client.query('COMMIT');
      return { attempt, invoke: true };
    } catch (error) {
      await client.query('ROLLBACK').catch(() => undefined);
      mapError(error);
    } finally {
      client.release();
    }
  }

  async finishPush(tenantId: string, userId: string, attempt: MemoryPushAttempt): Promise<void> {
    const client: PoolClient = await this.pool.connect();
    try {
      await client.query('BEGIN');
      const item = await client.query(
        `SELECT 1 FROM memory_workbench_items WHERE tenant_id=$1 AND user_id=$2 AND item_id=$3 FOR UPDATE`,
        [tenantId, userId, attempt.itemId]
      );
      if (item.rows.length === 0) {
        throw new MemoryWorkbenchError(
          'memory_workbench_item_not_found',
          'Memory item was not found.'
        );
      }
      const body = JSON.stringify(toAttemptJSON(attempt));
      const updated = await client.query(
        `UPDATE memory_workbench_push_attempts SET status=$6,result=$7
         WHERE tenant_id=$1 AND user_id=$2 AND item_id=$3 AND plugin_id=$4 AND attempt_id=$5 AND status='pending'`,
        [tenantId, userId, attempt.itemId, attempt.pluginId, attempt.id, attempt.status, body]
      );
      if (updated.rowCount !== 1) {
        throw new MemoryWorkbenchError(
          'memory_workbench_conflict',
          'Memory content or synchronization revision conflicts.'
        );
      }
      await client.query(
        `UPDATE memory_workbench_items SET plugin_status=$4,latest_push=$5,revision=revision+1,updated_at=$6
         WHERE tenant_id=$1 AND user_id=$2 AND item_id=$3`,
        [tenantId, userId, attempt.itemId, attempt.status, body, new Date()]
      );
      await client.query('COMMIT');
    } catch (error) {
      await client.query('ROLLBACK').catch(() => undefined);
      mapError(error);
    } finally {
      client.release();
    }
  }
}
