import { jsonDomainDeepEqual as isDeepStrictEqual } from '@keeco/contracts/json-domain';
import type { SessionItemView } from '@keeco/contracts';
import {
  historyContentDigest,
  SESSION_SUMMARY_PROVENANCE_LIMITS,
  type SessionToolEvidence,
  type SessionSummarySource,
  type SessionSummaryProvenance
} from '@keeco/agent-runtime/portable';
export type SessionSummaryToolSource = Extract<
  SessionSummaryProvenance['sources'][number],
  { kind: 'tool' }
>;
export type SessionSummaryItem = SessionItemView & { payload: Record<string, unknown> };
/** SessionContextService sorts nested JSON keys before storing a trace section.
 * Verify that exact presentation too, without rewriting the original receipt. */
function snapshotReceiptContent(content: string): string {
  const canonical = (value: unknown): unknown => {
    if (Array.isArray(value)) return value.map(canonical);
    if (value && typeof value === 'object')
      return Object.fromEntries(
        Object.entries(value)
          .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
          .map(([key, item]) => [key, canonical(item)])
      );
    return value;
  };
  const receipt = JSON.parse(content) as Record<string, unknown>;
  return JSON.stringify({
    outcome: receipt.outcome,
    result: canonical(receipt.result),
    ...(receipt.reason ? { reason: canonical(receipt.reason) } : {})
  });
}

/** Accept only the original receipt bytes or the exact older Session serialization.
 * Arguments, provider identity and every other evidence field remain unchanged. */
export function sessionEvidencePresentationMatches(
  expected: SessionToolEvidence,
  verified: SessionToolEvidence
): boolean {
  return (
    (expected.content === verified.content ||
      expected.content === snapshotReceiptContent(verified.content)) &&
    expected.digest === historyContentDigest(expected.content) &&
    isDeepStrictEqual({ ...verified, content: expected.content, digest: expected.digest }, expected)
  );
}

export function sessionSummaryEvidenceMatches(
  expected: Pick<SessionToolEvidence, 'reference' | 'digest' | 'tool' | 'runId' | 'callId'>,
  verified: SessionToolEvidence
): boolean {
  return (
    verified.reference === expected.reference &&
    verified.tool === expected.tool &&
    verified.runId === expected.runId &&
    verified.callId === expected.callId &&
    (verified.digest === expected.digest ||
      historyContentDigest(snapshotReceiptContent(verified.content)) === expected.digest)
  );
}

/** One source graph parser for admitted history and owner maintenance; loaders preserve their own access boundaries. */
export async function visitSessionSummarySources(
  section: { text: string; summarySource?: SessionSummarySource },
  load: (source: SessionSummarySource | undefined, text?: string) => Promise<SessionSummaryItem>,
  consume: (source: SessionSummaryToolSource) => Promise<void>,
  signal?: AbortSignal
): Promise<void> {
  const nonempty = (value: unknown): value is string =>
    typeof value === 'string' && value.length > 0 && value.length <= 2048;
  let nodes = 0;
  let bytes = 0;
  const seen = new Map<string, SessionSummarySource>();
  const path = new Set<string>();
  const tools = new Map<
    string,
    Extract<SessionSummaryProvenance['sources'][number], { kind: 'tool' }>
  >();
  const visit = async (
    source: SessionSummarySource | undefined,
    depth: number,
    text?: string
  ): Promise<void> => {
    if (
      ++nodes > SESSION_SUMMARY_PROVENANCE_LIMITS.nodes ||
      depth > SESSION_SUMMARY_PROVENANCE_LIMITS.depth
    )
      throw new Error('session_summary_provenance_limit');
    const item = await load(source, text);
    const key = item.itemId;
    if (path.has(key)) throw new Error('session_summary_provenance_cycle');
    const prior = seen.get(key);
    if (prior && !isDeepStrictEqual(prior, source))
      throw new Error('session_summary_changed_or_unavailable');
    if (prior) return;
    seen.set(key, source!);
    bytes += new TextEncoder().encode(JSON.stringify(item)).length;
    if (bytes > SESSION_SUMMARY_PROVENANCE_LIMITS.bytes)
      throw new Error('session_summary_provenance_limit');
    if (item.payload.automatic === undefined || item.payload.automatic === false) return;
    const provenance = item.payload.summaryProvenance as SessionSummaryProvenance | undefined;
    if (
      item.payload.automatic !== true ||
      !provenance ||
      provenance.version !== 'keeco-session-summary-provenance-v1' ||
      !nonempty(provenance.sourceDigest) ||
      provenance.sourceDigest !== item.payload.sourceDigest ||
      !Array.isArray(provenance.sources) ||
      provenance.sources.length > SESSION_SUMMARY_PROVENANCE_LIMITS.nodes
    )
      throw new Error('session_summary_provenance_required');
    path.add(key);
    for (const entry of provenance.sources) {
      signal?.throwIfAborted();
      if (!entry || typeof entry !== 'object')
        throw new Error('session_summary_provenance_required');
      if (entry.kind === 'summary') await visit(entry.source, depth + 1);
      else if (
        entry.kind === 'tool' &&
        [entry.runId, entry.callId, entry.reference, entry.digest, entry.tool].every(nonempty)
      ) {
        if (++nodes > SESSION_SUMMARY_PROVENANCE_LIMITS.nodes)
          throw new Error('session_summary_provenance_limit');
        const priorTool = tools.get(entry.reference);
        if (priorTool && !isDeepStrictEqual(priorTool, entry))
          throw new Error('session_summary_provenance_conflict');
        tools.set(entry.reference, entry);
      } else throw new Error('session_summary_provenance_required');
    }
    path.delete(key);
  };
  await visit(section.summarySource, 0, section.text);
  for (const entry of tools.values()) await consume(entry);
  for (const source of seen.values()) await load(source);
}
