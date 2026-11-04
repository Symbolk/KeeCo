import { z } from 'zod';
import type { DataInvocation, VersionRef } from './contracts.js';
import { withDataRead } from './ports.js';
import { sourceTextDigest, textDigest, type Representation, UnifiedDataStore } from './store.js';

const id = z
  .string()
  .regex(/^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
const page = {
  offset: z.number().int().min(0).default(0),
  limit: z.number().int().min(1).max(100).default(20)
};
const source = { generationId: id, collectionId: id.optional(), readId: id.optional() };
const graph = {
  generationIds: z.array(id).min(1).max(100),
  collectionId: id.optional(),
  readId: id.optional()
};
export const dataExplorationSchemas = {
  'data.sources': z.strictObject({
    ...page,
    collectionId: id.optional(),
    readId: id.optional(),
    kind: z.enum(['document', 'table', 'graph']).optional()
  }),
  'data.read': z.strictObject({
    ...source,
    offset: z.number().int().min(0).default(0),
    length: z.number().int().min(1).max(16000).default(6000)
  }),
  'data.search': z.strictObject({ query: z.string().trim().min(1).max(1000), ...graph, ...page }),
  'data.table.describe': z.strictObject(source),
  'data.table.rows': z.strictObject({ ...source, ...page }),
  'data.graph.schema': z.strictObject(graph),
  'data.graph.entities': z.strictObject({
    ...graph,
    query: z.string().max(500).default(''),
    ...page
  }),
  'data.graph.traverse': z.strictObject({
    ...graph,
    entity: z.string().min(1).max(1000),
    direction: z.enum(['out', 'in', 'both']).default('out'),
    relations: z.array(z.string().min(1).max(200)).max(100).optional(),
    maxHops: z.number().int().min(1).max(6).default(1),
    maxResults: z.number().int().min(1).max(100).default(20)
  })
};
export type DataExplorationTool = keyof typeof dataExplorationSchemas;
export const dataExplorationDescriptions: Record<DataExplorationTool, string> = {
  'data.sources':
    '分页发现已接入且当前获准的资料，返回可用于后续工具的 generationId、来源版本及类型。不是项目文件目录；目录为空不表示项目没有文件。',
  'data.read':
    '按 generationId 分页读取精确原文；offset/length 为解析文本的 UTF-16 字符位置，不是页码。按 nextOffset 继续，禁止把片段当全文。版本变化或权限撤销会拒绝读取。',
  'data.search':
    '在指定资料中进行词法分块检索，返回原文片段、来源版本和字符定位，可用 data.read 补读上下文。这是词法检索，不是语义向量检索。没有命中不证明资料不含相关事实。',
  'data.table.describe':
    '查看指定已接入表格的完整列名、行数及有界样本。字段值保持原始字符串，样本不代表完整数据。',
  'data.table.rows':
    '分页读取指定表格的原始记录，返回来源版本及 CSV 记录、JSON 路径或工作表行位置。计算使用 data.query 的确定性结果，不对预览口算。',
  'data.graph.schema':
    '检查指定关系数据的实际关系名称、可用实体类型及边数。来源关系不代表已核验的文档事实。',
  'data.graph.entities':
    '在指定关系数据中分页搜索实体的原始名称；同名不自动合并账号或其他业务实体。',
  'data.graph.traverse':
    '沿指定关系数据做有界邻居查询/路径遍历。maxHops=1 查询邻居，支持方向与逐跳关系过滤，保留平行边和来源证据；truncated 表示尚有未返回或未探索内容，不宣称全局最优路径。'
};

const provenance = (r: Pick<Representation, 'id' | 'name' | 'source'>) => ({
  generationId: r.id,
  name: r.name ?? r.id,
  version: r.source
});
const pageOf = <T>(items: T[], offset: number, limit: number) => ({
  items: items.slice(offset, offset + limit),
  total: items.length,
  nextOffset: offset + limit < items.length ? offset + limit : null
});
export type DataReadView = Pick<UnifiedDataStore, 'list' | 'resources' | 'authority'> &
  Partial<Pick<UnifiedDataStore, 'catalog' | 'tablePage'>>;

/** Exact source access is revalidated before and after every exploration result. */
export async function readDataRepresentations(
  store: DataReadView,
  inv: DataInvocation,
  ids: string[]
) {
  return withDataRead(store.authority, inv, () => readRepresentationsInScope(store, inv, ids));
}

async function readRepresentationsInScope(store: DataReadView, inv: DataInvocation, ids: string[]) {
  if (new Set(ids).size !== ids.length) throw new Error('data_duplicate_source');
  const catalog = await store.list(inv, ids);
  const selected: Representation[] = [];
  for (const id of ids) {
    const r = catalog.find((item) => item.id === id);
    if (!r) throw new Error('data_source_unavailable');
    inv.signal.throwIfAborted();
    if (textDigest(await store.resources.read(inv, r.source)) !== sourceTextDigest(r.source))
      throw new Error('data_source_changed');
    selected.push(r);
  }
  return selected;
}

export function dataTextChunks(text: string, size = 1800, overlap = 200) {
  if (
    !Number.isInteger(size) ||
    !Number.isInteger(overlap) ||
    size < 1 ||
    overlap < 0 ||
    overlap >= size
  )
    throw new Error('data_chunk_configuration_invalid');
  const chunks: { offset: number; end: number; text: string }[] = [];
  for (let offset = 0; offset < text.length; offset += size - overlap) {
    const end = Math.min(offset + size, text.length);
    chunks.push({ offset, end, text: text.slice(offset, end) });
    if (end === text.length) break;
  }
  return chunks;
}

interface Edge {
  subject: string;
  relation: string;
  object: string;
  evidence: ReturnType<typeof provenance> & { locator: string; quote: string };
}
function edgesOf(sources: Representation[]): Edge[] {
  const edges: Edge[] = [];
  for (const r of sources) {
    if (
      r.kind !== 'graph' ||
      !['subject', 'relation', 'object'].every((column) => r.columns.includes(column))
    )
      throw new Error('data_graph_required');
    for (const [index, row] of r.rows.entries()) {
      if (!row.subject || !row.relation || !row.object)
        throw new Error('data_graph_entity_missing');
      const extracted = r.graphEvidence?.[index];
      edges.push({
        subject: row.subject,
        relation: row.relation,
        object: row.object,
        evidence: {
          ...provenance(r),
          locator: extracted
            ? `text:${extracted.offset}`
            : (r.table?.rowLocators[index] ?? `csv:record:${index + 2}`),
          quote: extracted?.quote ?? JSON.stringify(row)
        }
      });
    }
  }
  return edges;
}

/** Bounded breadth-first paths retain parallel assertions and avoid repeated nodes. */
export function traverseDataGraph(
  edges: Edge[],
  args: z.infer<(typeof dataExplorationSchemas)['data.graph.traverse']>,
  signal: AbortSignal
) {
  const adjacency = new Map<string, { next: string; edge: Edge }[]>();
  const add = (from: string, next: string, edge: Edge) => {
    const entries = adjacency.get(from) ?? [];
    entries.push({ next, edge });
    adjacency.set(from, entries);
  };
  for (const edge of edges) {
    signal.throwIfAborted();
    if (args.relations?.length && !args.relations.includes(edge.relation)) continue;
    if (args.direction !== 'in') add(edge.subject, edge.object, edge);
    if (args.direction !== 'out' && (args.direction !== 'both' || edge.subject !== edge.object))
      add(edge.object, edge.subject, edge);
  }
  const queue: { nodes: string[]; edges: Edge[] }[] = [{ nodes: [args.entity], edges: [] }];
  const paths: { nodes: string[]; edges: Edge[] }[] = [];
  let truncated = false,
    expansions = 0;
  for (let cursor = 0; cursor < queue.length; cursor++) {
    signal.throwIfAborted();
    const path = queue[cursor]!;
    if (path.edges.length >= args.maxHops) continue;
    for (const item of adjacency.get(path.nodes.at(-1)!) ?? []) {
      if (++expansions > 10000)
        return { paths, truncated: true, reason: 'expansion_limit', maxHops: args.maxHops };
      if (path.nodes.includes(item.next)) continue;
      if (paths.length === args.maxResults)
        return { paths, truncated: true, reason: 'result_limit', maxHops: args.maxHops };
      const next = { nodes: [...path.nodes, item.next], edges: [...path.edges, item.edge] };
      paths.push(next);
      queue.push(next);
    }
  }
  // Depth is an explicit scope, not evidence that no further relationships exist.
  for (const path of paths)
    if (
      path.edges.length === args.maxHops &&
      (adjacency.get(path.nodes.at(-1)!) ?? []).some((item) => !path.nodes.includes(item.next))
    )
      truncated = true;
  return { paths, truncated, reason: truncated ? 'depth_limit' : null, maxHops: args.maxHops };
}

export async function exploreData(
  store: DataReadView,
  inv: DataInvocation,
  tool: DataExplorationTool,
  raw: unknown
): Promise<unknown> {
  return withDataRead(store.authority, inv, () => exploreInScope(store, inv, tool, raw));
}

async function exploreInScope(
  store: DataReadView,
  inv: DataInvocation,
  tool: DataExplorationTool,
  raw: unknown
): Promise<unknown> {
  let used: Representation[] = [];
  const pagedSources: VersionRef[] = [];
  let result: unknown;
  if (tool === 'data.sources') {
    const args = dataExplorationSchemas[tool].parse(raw);
    const catalog = (await (store.catalog ? store.catalog(inv) : store.list(inv))).filter(
      (r) => !args.kind || r.kind === args.kind
    );
    // Check all returned metadata at its original owner; absence of a visibility adapter grants nothing.
    for (const r of catalog.slice(args.offset, args.offset + args.limit)) {
      inv.signal.throwIfAborted();
      if (textDigest(await store.resources.read(inv, r.source)) !== sourceTextDigest(r.source))
        throw new Error('data_source_changed');
    }
    await store.authority.authorize(inv, 'query');
    inv.signal.throwIfAborted();
    return {
      ...pageOf(
        catalog.map((r) => ({ ...provenance(r), kind: r.kind })),
        args.offset,
        args.limit
      ),
      consistency: 'current-source-versions'
    };
  } else if (tool === 'data.read') {
    const args = dataExplorationSchemas[tool].parse(raw);
    used = await readRepresentationsInScope(store, inv, [args.generationId]);
    const r = used[0]!,
      end = Math.min(args.offset + args.length, r.text.length);
    if (args.offset > r.text.length) throw new Error('data_offset_out_of_range');
    result = {
      ...provenance(r),
      text: r.text.slice(args.offset, end),
      locator: `text:${args.offset}`,
      offset: args.offset,
      end,
      totalLength: r.text.length,
      nextOffset: end < r.text.length ? end : null
    };
  } else if (tool === 'data.search') {
    const args = dataExplorationSchemas[tool].parse(raw);
    used = await readRepresentationsInScope(store, inv, args.generationIds);
    const tokens = [...new Set(args.query.toLocaleLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [])];
    // Han bigrams make ordinary Chinese phrases usable without pretending to do semantic retrieval.
    for (const word of [...tokens])
      if (/\p{Script=Han}/u.test(word))
        for (let i = 0; i < word.length - 1; i++) tokens.push(word.slice(i, i + 2));
    const terms = [...new Set(tokens)];
    if (!terms.length) throw new Error('data_search_terms_required');
    const hits = used
      .flatMap((r) =>
        dataTextChunks(r.text).map((chunk) => ({
          ...provenance(r),
          locator: `text:${chunk.offset}`,
          ...chunk,
          score: terms.reduce(
            (sum, term) => sum + (chunk.text.toLocaleLowerCase().includes(term) ? term.length : 0),
            0
          )
        }))
      )
      .filter((hit) => hit.score > 0)
      .sort(
        (a, b) =>
          b.score - a.score || a.generationId.localeCompare(b.generationId) || a.offset - b.offset
      );
    result = {
      strategy: 'lexical-chunks-v1',
      semantic: false,
      ...pageOf(hits, args.offset, args.limit)
    };
  } else if (tool === 'data.table.describe' || tool === 'data.table.rows') {
    const args = dataExplorationSchemas[tool].parse(raw);
    const paging =
      tool === 'data.table.rows'
        ? dataExplorationSchemas['data.table.rows'].parse(raw)
        : { offset: 0, limit: 5 };
    const { offset, limit } = paging;
    if (store.tablePage) {
      const page = await store.tablePage(inv, args.generationId, offset, limit);
      const source = page.metadata.source;
      if (textDigest(await store.resources.read(inv, source)) !== sourceTextDigest(source))
        throw new Error('data_source_changed');
      pagedSources.push(source);
      result = {
        ...provenance(page.metadata),
        sqlTableName: 't_' + page.metadata.id.replaceAll('-', ''),
        columns: page.metadata.columns,
        format: page.metadata.format,
        ...(page.cellTypes ? { cellTypes: page.cellTypes } : {}),
        rowCount: page.total,
        total: page.total,
        nextOffset: page.nextOffset,
        items: page.items
      };
    } else {
      used = await readRepresentationsInScope(store, inv, [args.generationId]);
      const r = used[0]!;
      if (r.kind === 'document') throw new Error('data_table_required');
      result = {
        ...provenance(r),
        sqlTableName: 't_' + r.id.replaceAll('-', ''),
        columns: r.columns,
        format: r.table?.format ?? 'csv',
        ...(r.table ? { cellTypes: r.table.cellTypes.slice(offset, offset + limit) } : {}),
        rowCount: r.rows.length,
        ...pageOf(
          r.rows.map((values, index) => ({
            values,
            locator: r.graphEvidence?.[index]
              ? `text:${r.graphEvidence[index]!.offset}`
              : (r.table?.rowLocators[index] ?? `csv:record:${index + 2}`),
            ...(r.graphEvidence?.[index]
              ? { quote: r.graphEvidence[index]!.quote, derived: true }
              : {})
          })),
          offset,
          limit
        )
      };
    }
  } else {
    const args = dataExplorationSchemas[tool].parse(raw);
    used = await readRepresentationsInScope(store, inv, args.generationIds);
    const edges = edgesOf(used);
    if (tool === 'data.graph.schema')
      result = {
        relations: [...new Set(edges.map((edge) => edge.relation))].sort(),
        edgeCount: edges.length,
        entityCount: new Set(edges.flatMap((edge) => [edge.subject, edge.object])).size,
        sources: used.map(provenance),
        entityTypes: [
          ...new Set(
            used
              .flatMap((r) => r.rows.flatMap((row) => [row.subjectType, row.objectType]))
              .filter(Boolean)
          )
        ].sort(),
        extractionTruncated: used.some((r) => r.graphTruncated)
      };
    else if (tool === 'data.graph.entities') {
      const input = dataExplorationSchemas[tool].parse(raw);
      const entities = [...new Set(edges.flatMap((edge) => [edge.subject, edge.object]))]
        .filter((entity) => entity.toLocaleLowerCase().includes(input.query.toLocaleLowerCase()))
        .sort();
      result = {
        ...pageOf(entities, input.offset, input.limit),
        sources: used.map(provenance),
        extractionTruncated: used.some((r) => r.graphTruncated)
      };
    } else
      result = {
        ...traverseDataGraph(
          edges,
          dataExplorationSchemas['data.graph.traverse'].parse(raw),
          inv.signal
        ),
        extractionTruncated: used.some((r) => r.graphTruncated),
        evidenceMethod: used.some((r) => r.graphEvidence)
          ? 'agent-extracted; exact-source-quotes'
          : 'source-table'
      };
  }
  for (const source of [...used.map((r) => r.source), ...pagedSources]) {
    inv.signal.throwIfAborted();
    if (textDigest(await store.resources.read(inv, source)) !== sourceTextDigest(source))
      throw new Error('data_source_changed');
  }
  await store.authority.authorize(inv, 'query');
  inv.signal.throwIfAborted();
  return result;
}
