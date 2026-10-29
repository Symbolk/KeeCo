import {
  queryInputSchema,
  queryPlanSchema,
  evidenceBundleSchema,
  type DataInvocation,
  type EvidenceBundle
} from './contracts.js';
import { UnifiedDataStore, textDigest, sourceTextDigest, type Representation } from './store.js';
import { decimalCents, formatCents } from './csv.js';
const similarity = (a: number[], b: number[]) => {
  if (a.length !== b.length) return -1;
  const dot = a.reduce((sum, x, i) => sum + x * b[i]!, 0),
    norm = Math.hypot(...a) * Math.hypot(...b);
  return norm ? dot / norm : 0;
};
/** First bounded vertical: document condition -> graph entity set -> two-table join -> exact aggregate -> original evidence.
 * No SQL, arbitrary code, owner writes or general tool loops are accepted in a query plan. */
export async function queryData(
  store: UnifiedDataStore,
  inv: DataInvocation,
  input: unknown
): Promise<EvidenceBundle> {
  if (queryInputSchema.parse(input).readId)
    throw new Error('data_pinned_query_requires_publication_reader');
  const { question } = queryInputSchema.parse(input);
  const result: EvidenceBundle = {
    consistency: 'pinned',
    status: 'insufficient',
    totals: [],
    sources: [],
    calculation: {
      join: 'many-to-one',
      matchedRows: 0,
      excludedRows: 0,
      precision: 'decimal-2',
      steps: []
    },
    issues: [],
    generationIds: []
  };
  const fail = (
    issue: EvidenceBundle['issues'][number],
    status: EvidenceBundle['status'] = 'insufficient'
  ) => {
    result.status = status;
    result.issues.push(issue);
    result.totals = [];
    result.sources = [];
    result.generationIds = [];
    return evidenceBundleSchema.parse(result);
  };
  const catalog = await store.list(inv),
    readable: Representation[] = [];
  for (const representation of catalog) {
    try {
      if (
        textDigest(await store.resources.read(inv, representation.source)) !==
        sourceTextDigest(representation.source)
      )
        return fail('source_changed');
      readable.push(representation);
    } catch {
      inv.signal.throwIfAborted();
      result.issues.push('missing_source');
    }
  }
  if (!readable.length) return fail('missing_source');
  const vector = (await store.models.embed?.(inv, question)) ?? [];
  if (!store.models.plan) throw new Error('data_analysis_model_unavailable');
  const documents = readable
    .filter((r) => r.kind === 'document')
    .sort((a, b) => similarity(b.vector, vector) - similarity(a.vector, vector))
    .slice(0, 8);
  const planned = queryPlanSchema.safeParse(
    await store.models.plan(inv, {
      question,
      catalog: [
        ...documents.map((r) => ({ id: r.id, kind: r.kind, text: r.text })),
        ...readable
          .filter((r) => r.kind !== 'document')
          .map((r) => ({
            id: r.id,
            kind: r.kind,
            columns: r.columns,
            ...(r.kind === 'graph'
              ? { relations: [...new Set(r.rows.map((row) => row.relation))] }
              : {})
          }))
      ]
    })
  );
  if (!planned.success) return fail('invalid_plan');
  const p = planned.data,
    doc = documents.find((r) => r.id === p.documentId),
    graph = readable.find((r) => r.id === p.graphId && r.kind === 'graph'),
    left = readable.find((r) => r.id === p.leftTableId && r.kind === 'table'),
    right = readable.find((r) => r.id === p.rightTableId && r.kind === 'table');
  if (
    !doc ||
    !graph ||
    !left ||
    !right ||
    left.id === right.id ||
    !left.columns.includes(p.leftKey) ||
    !left.columns.includes(p.entityColumn) ||
    [p.rightKey, p.amountColumn, p.currencyColumn].some((c) => !right.columns.includes(c))
  )
    return fail('invalid_plan');
  result.generationIds = [doc.id, graph.id, left.id, right.id];
  // G0 deterministic condition vocabulary: explicit relation=object quoted in original Markdown.
  // A model paraphrase is not accepted as a proven predicate.
  const directives = new Set(
    doc.text
      .split(/\r?\n/)
      .filter((line) => line.startsWith('Condition: '))
      .map((line) => line.slice(11).trim())
  );
  if (
    directives.size !== 1 ||
    !directives.has(p.condition.quote) ||
    !doc.text.includes(p.condition.quote) ||
    p.condition.quote.trim() !== `${p.condition.relation}=${p.condition.object}`
  )
    return fail('unverified_condition');
  result.sources.push({
    version: doc.source,
    locator: `text:${doc.text.indexOf(p.condition.quote)}`,
    quote: p.condition.quote
  });
  const edges = graph.rows
    .map((row, i) => ({ row, i }))
    .filter(
      ({ row }) => row.relation === p.condition.relation && row.object === p.condition.object
    );
  const entities = new Set(edges.map(({ row }) => row.subject));
  if (!entities.size) return fail('no_matching_entities');
  for (const { row, i } of edges) {
    const alternatives = graph.rows.filter(
      (r) => r.subject === row.subject && r.relation === row.relation
    );
    if (alternatives.some((r) => r.object !== row.object))
      return fail('unverified_condition', 'conflicted');
    result.sources.push({
      version: graph.source,
      locator: graph.graphEvidence?.[i]
        ? `text:${graph.graphEvidence[i]!.offset}`
        : `csv:record:${i + 2}`,
      quote: graph.graphEvidence?.[i]?.quote ?? JSON.stringify(row)
    });
  }
  const selected = left.rows
    .map((row, i) => ({ row, i }))
    .filter(({ row }) => entities.has(row[p.entityColumn]));
  result.calculation.excludedRows = left.rows.length - selected.length;
  const seen = new Set<string>(),
    totals = new Map<string, bigint>();
  for (const { row, i } of selected) {
    inv.signal.throwIfAborted();
    const key = row[p.leftKey]!;
    if (!key || seen.has(key)) return fail('ambiguous_join', 'conflicted');
    seen.add(key);
    const matches = right.rows.map((r, j) => ({ r, j })).filter(({ r }) => r[p.rightKey] === key);
    if (!matches.length) return fail('missing_join', 'partial');
    if (matches.length !== 1) return fail('ambiguous_join', 'conflicted');
    const { r, j } = matches[0]!;
    const currency = r[p.currencyColumn]!;
    if (!/^[A-Z]{3}$/.test(currency)) return fail('invalid_amount');
    try {
      totals.set(currency, (totals.get(currency) ?? 0n) + decimalCents(r[p.amountColumn]!));
    } catch {
      return fail('invalid_amount');
    }
    result.sources.push(
      { version: left.source, locator: `csv:record:${i + 2}`, quote: JSON.stringify(row) },
      { version: right.source, locator: `csv:record:${j + 2}`, quote: JSON.stringify(r) }
    );
    result.calculation.matchedRows++;
  }
  for (const source of [doc, graph, left, right]) {
    try {
      if (
        textDigest(await store.resources.read(inv, source.source)) !==
        sourceTextDigest(source.source)
      )
        return fail('source_changed');
    } catch {
      inv.signal.throwIfAborted();
      return fail('missing_source');
    }
  }
  await store.authority.authorize(inv, 'query');
  inv.signal.throwIfAborted();
  result.calculation.steps = [
    'document-condition',
    'graph-entities',
    'filter-table',
    'join-table',
    'decimal-aggregate',
    'verify-originals'
  ];
  result.totals = [...totals]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([currency, value]) => ({ currency, value: formatCents(value) }));
  result.status = result.issues.length ? 'partial' : 'supported';
  return evidenceBundleSchema.parse(result);
}
