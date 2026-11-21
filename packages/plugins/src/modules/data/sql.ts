import { fork } from 'node:child_process';
import { z } from 'zod';
import type { DataInvocation } from './contracts.js';
import { readDataRepresentations, type DataReadView } from './exploration.js';
import { sourceTextDigest, textDigest } from './store.js';
import { withDataRead } from './ports.js';

export const dataSqlSchema = z.strictObject({
  generationIds: z.array(z.string().uuid()).min(1).max(30),
  collectionId: z.string().uuid().optional(),
  readId: z.string().uuid().optional(),
  sql: z.string().trim().min(1).max(16000),
  params: z
    .array(z.union([z.string().max(8000), z.number().finite(), z.null()]))
    .max(100)
    .default([]),
  limit: z.number().int().min(1).max(1000).default(100)
});
export const dataSqlTableName = (generationId: string) => 't_' + generationId.replaceAll('-', '');
export const dataSqlDescription =
  '对明确选定的已接入表格执行只读 SQLite SELECT/CTE 查询。先用 data.table.describe 获取 sqlTableName 和列名；列值为原始文本，_source_record 是兼容记录序号，真实定位使用 _source_locator（CSV 记录、JSON Pointer 或工作表原始行）；派生图的原文引用通过 data.table.rows 获取，不把图记录序号写成 CSV 来源。金额使用 decimal_sum(列) 和 decimal_compare(a,b)，禁用浮点 sum/avg，不推断单位。只允许当前资料表和获准函数，不能访问业务数据库、文件或网络。返回输入来源证据与实际 SQL；这不证明任意 SQL 的业务口径正确。可传 readId 固定版本。';

export async function queryDataSql(view: DataReadView, inv: DataInvocation, raw: unknown) {
  const args = dataSqlSchema.parse(raw);
  const sources = await readDataRepresentations(view, inv, args.generationIds);
  if (sources.some((source) => source.kind === 'document')) throw new Error('data_table_required');
  const tables = sources.map((source) => ({
    name: dataSqlTableName(source.id),
    columns: source.columns,
    rows: source.rows,
    locators: source.rows.map((_, index) =>
      source.graphEvidence?.[index]
        ? `text:${source.graphEvidence[index]!.offset}`
        : (source.table?.rowLocators[index] ?? `csv:record:${index + 2}`)
    )
  }));
  if (Buffer.byteLength(JSON.stringify(tables)) > 8 * 1024 * 1024)
    throw new Error('data_sql_input_limit');
  inv.signal.throwIfAborted();
  const worker = fork(new URL('./sql-worker.js', import.meta.url), [], {
    execPath: process.execPath,
    env: {},
    stdio: ['ignore', 'ignore', 'ignore', 'ipc'],
    execArgv: ['--max-old-space-size=64']
  });
  const result = await new Promise<{
    columns: string[];
    rows: Record<string, unknown>[];
    truncated: boolean;
  }>((resolve, reject) => {
    const timeout = setTimeout(() => reject(new Error('data_sql_deadline')), 5000);
    const abort = () => reject(inv.signal.reason ?? new Error('data_sql_canceled'));
    const cleanup = () => {
      clearTimeout(timeout);
      inv.signal.removeEventListener('abort', abort);
    };
    inv.signal.addEventListener('abort', abort, { once: true });
    worker.once('message', (raw) => {
      const message = raw as {
        error?: string;
        result: { columns: string[]; rows: Record<string, unknown>[]; truncated: boolean };
      };
      cleanup();
      if (message.error) reject(new Error(`data_sql_rejected: ${message.error}`));
      else resolve(message.result);
    });
    worker.once('error', (error) => {
      cleanup();
      reject(error);
    });
    worker.once('exit', (code) => {
      cleanup();
      reject(new Error(`data_sql_worker_exit:${code}`));
    });
    worker.send({ ...args, tables });
    if (inv.signal.aborted) abort();
  }).finally(async () => {
    if (worker.pid !== undefined && worker.exitCode === null && worker.signalCode === null) {
      await new Promise<void>((resolve) => {
        worker.once('exit', () => resolve());
        worker.kill('SIGKILL');
      });
    }
  });
  await withDataRead(view.authority, inv, async () => {
    for (const source of sources) {
      if (
        textDigest(await view.resources.read(inv, source.source)) !==
        sourceTextDigest(source.source)
      )
        throw new Error('data_source_changed');
    }
    await view.authority.authorize(inv, 'query');
  });
  inv.signal.throwIfAborted();
  return {
    ...result,
    sql: args.sql,
    evidenceScope: 'input-sources',
    sources: sources.map((source) => ({
      generationId: source.id,
      name: source.name ?? source.id,
      version: source.source,
      sqlTableName: dataSqlTableName(source.id),
      rows: source.rows.length
    })),
    numericPolicy:
      'columns-are-text; decimal_sum uses exact two-decimal arithmetic; arbitrary SQL expressions retain SQLite semantics'
  };
}
