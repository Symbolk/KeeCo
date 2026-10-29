import { z } from 'zod';
import { newEntityId } from '@keeco/ids';
import type { SqliteDatabase } from '@keeco/storage';
import type { DataInvocation } from './contracts.js';
import type { DataAuthority } from './ports.js';
export const dataCollectionSchemas = {
  'data.collection.create': z.strictObject({ name: z.string().trim().min(1).max(200) }),
  'data.collection.list': z.strictObject({
    offset: z.number().int().min(0).default(0),
    limit: z.number().int().min(1).max(100).default(20)
  })
};
export type DataCollectionTool = keyof typeof dataCollectionSchemas;
export const dataCollectionDescriptions: Record<DataCollectionTool, string> = {
  'data.collection.create':
    '创建当前账号的数据集合。名称不是身份；返回的 collectionId 可跨会话用于发布、历史和读取，不转移来源权限。',
  'data.collection.list': '分页查看当前账号已创建的数据集合，来源在实际读取时仍逐项授权。'
};
export async function dataCollections(
  db: SqliteDatabase,
  authority: DataAuthority,
  inv: DataInvocation,
  tool: DataCollectionTool,
  raw: unknown
) {
  await authority.authorize(inv, tool === 'data.collection.create' ? 'store' : 'query');
  inv.signal.throwIfAborted();
  await initializeDataCollections(db);
  if (tool === 'data.collection.create') {
    const args = dataCollectionSchemas[tool].parse(raw),
      id = newEntityId();
    await db.transaction([
      {
        sql: 'INSERT INTO data_collections VALUES(?,?,?,?,?)',
        params: [id, inv.accountId, inv.installationId, args.name, Date.now()]
      }
    ]);
    return { collectionId: id, name: args.name };
  }
  const args = dataCollectionSchemas[tool].parse(raw);
  const rows = (
    await db.query(
      'SELECT id,name,created_at FROM data_collections WHERE account_id=? AND installation_id=? ORDER BY id LIMIT ? OFFSET ?',
      [inv.accountId, inv.installationId, args.limit + 1, args.offset]
    )
  ).rows;
  return {
    items: rows
      .slice(0, args.limit)
      .map((r) => ({ collectionId: r.id, name: r.name, createdAt: r.created_at })),
    nextOffset: rows.length > args.limit ? args.offset + args.limit : null
  };
}
async function initializeDataCollections(db: SqliteDatabase) {
  await db.migrate('data-collections', 1, [
    {
      sql: 'CREATE TABLE data_collections(id TEXT PRIMARY KEY,account_id TEXT NOT NULL,installation_id TEXT NOT NULL,name TEXT NOT NULL,created_at INTEGER NOT NULL)'
    }
  ]);
}
export async function resolveDataCollection(
  db: SqliteDatabase,
  inv: DataInvocation,
  collectionId: string
) {
  await initializeDataCollections(db);
  if (
    !(
      await db.query(
        'SELECT 1 FROM data_collections WHERE id=? AND account_id=? AND installation_id=?',
        [collectionId, inv.accountId, inv.installationId]
      )
    ).rows.length
  )
    throw new Error('data_collection_unavailable');
  return { ...inv, collectionId };
}
