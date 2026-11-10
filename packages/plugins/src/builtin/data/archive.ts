import { isDeepStrictEqual } from 'node:util';
import { parseTable } from './csv.js';
import { parseDataTables } from './tables.js';
import { z } from 'zod';
import { versionRefSchema } from './contracts.js';
import { sourceTextDigest, textDigest, type Representation } from './store.js';

const id = z.string().uuid();
const representationSchema = z.strictObject({
  id,
  name: z.string().max(1000).optional(),
  kind: z.enum(['document', 'table', 'graph']),
  source: versionRefSchema,
  text: z.string().max(2 * 1024 * 1024),
  columns: z.array(z.string().min(1).max(1000)).max(200),
  rows: z.array(z.record(z.string(), z.string())).max(20000),
  vector: z.array(z.number()).max(0),
  graphEvidence: z
    .array(
      z.strictObject({
        quote: z.string().min(1),
        offset: z.number().int().min(0),
        method: z.literal('agent-extracted')
      })
    )
    .max(5000)
    .optional(),
  graphTruncated: z.boolean().optional(),
  table: z
    .strictObject({
      key: z.string(),
      format: z.enum(['json', 'xlsx']),
      rowLocators: z.array(z.string()),
      cellTypes: z.array(z.record(z.string(), z.string()))
    })
    .optional()
});
const bundleSchema = z.strictObject({
  format: z.literal('keeco-data-bundle'),
  version: z.literal(1),
  sources: z
    .array(z.strictObject({ digest: z.string(), representation: representationSchema }))
    .max(1000)
});
export const canonicalDataJson = (value: unknown): string =>
  JSON.stringify(value, (_key, item: unknown) =>
    item && typeof item === 'object' && !Array.isArray(item)
      ? Object.fromEntries(Object.entries(item).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)))
      : item
  );
export const dataArchiveLimit = 32 * 1024 * 1024;
export function encodeDataArchive(records: Representation[]): string {
  const text = JSON.stringify({
    format: 'keeco-data-bundle',
    version: 1,
    sources: records.map((r) => {
      // Model caches are independently governed live resources, never trusted on import.
      const representation = { ...r, vector: [] };
      return { digest: textDigest(canonicalDataJson(representation)), representation };
    })
  });
  if (Buffer.byteLength(text) > dataArchiveLimit) throw new Error('data_archive_limit');
  decodeDataArchive(text);
  return text;
}
export function decodeDataArchive(text: string): Representation[] {
  if (Buffer.byteLength(text) > dataArchiveLimit) throw new Error('data_archive_limit');
  const bundle = bundleSchema.parse(JSON.parse(text));
  const ids = new Set<string>(),
    identities = new Set<string>();
  for (const entry of bundle.sources) {
    const r = entry.representation;
    if (ids.has(r.id)) throw new Error('data_archive_duplicate');
    ids.add(r.id);
    const identity = canonicalDataJson([r.source.resource, r.kind, r.table?.key ?? '']);
    if (identities.has(identity)) throw new Error('data_archive_duplicate_source');
    identities.add(identity);
    if (r.source.readMode === 'observed') throw new Error('data_snapshot_required');
    if (
      r.kind === 'graph' &&
      (['subject', 'relation', 'object'].some((c) => !r.columns.includes(c)) ||
        r.rows.some((row) => !row.subject || !row.relation || !row.object))
    )
      throw new Error('data_graph_schema_invalid');
    if (
      entry.digest !== textDigest(canonicalDataJson(r)) ||
      textDigest(r.text) !== sourceTextDigest(r.source)
    )
      throw new Error('data_archive_digest_mismatch');
    if (
      new Set(r.columns).size !== r.columns.length ||
      r.columns.some((c) => ['__proto__', 'constructor', 'prototype'].includes(c)) ||
      r.rows.some((row) => Object.keys(row).some((c) => !r.columns.includes(c)))
    )
      throw new Error('data_archive_columns_invalid');
    if (r.kind === 'document' && (r.columns.length || r.rows.length))
      throw new Error('data_archive_document_invalid');
    if (
      r.graphEvidence &&
      (r.kind !== 'graph' ||
        r.graphEvidence.length !== r.rows.length ||
        r.graphEvidence.some((e) => r.text.slice(e.offset, e.offset + e.quote.length) !== e.quote))
    )
      throw new Error('data_graph_evidence_invalid');
    if (r.kind !== 'document' && !r.graphEvidence) {
      const parsed = r.table
        ? parseDataTables(
            r.table.format === 'xlsx'
              ? 'source.xlsx'
              : /jsonl:/.test(r.table.rowLocators[0] ?? '')
                ? 'source.jsonl'
                : 'source.json',
            r.text
          ).find((t) => t.key === r.table?.key)
        : parseTable(r.text);
      if (
        !parsed ||
        !isDeepStrictEqual(parsed.columns, r.columns) ||
        !isDeepStrictEqual(parsed.rows, r.rows) ||
        (r.table &&
          'rowLocators' in parsed &&
          'cellTypes' in parsed &&
          (!isDeepStrictEqual(parsed.rowLocators, r.table.rowLocators) ||
            !isDeepStrictEqual(parsed.cellTypes, r.table.cellTypes)))
      )
        throw new Error('data_archive_representation_mismatch');
    }
    if (
      r.table &&
      (r.kind !== 'table' ||
        r.table.rowLocators.length !== r.rows.length ||
        r.table.cellTypes.length !== r.rows.length)
    )
      throw new Error('data_archive_table_invalid');
  }
  return bundle.sources.map(
    (entry) => JSON.parse(JSON.stringify(entry.representation)) as Representation
  );
}
export interface DataArchiveOwner {
  put(
    content: string,
    name: string,
    idempotencyKey: string
  ): Promise<{ artifactId: string; digest: string }>;
  read(artifactId: string, expectedDigest: string): Promise<string>;
}
