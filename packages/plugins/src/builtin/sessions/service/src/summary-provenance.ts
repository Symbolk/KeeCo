import {
  SESSION_SUMMARY_PROVENANCE_LIMITS,
  sessionToolEvidence,
  type SessionSummaryProvenance,
  type SessionSummarySource
} from '@keeco/agent-protocol';
import type { SessionItemView } from '@keeco/contracts';
import type { ContextSnapshot } from './context.js';
import { SessionError } from './domain.js';
import { sessionItemEvidence } from './item-evidence.js';

const record = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === 'object' && !Array.isArray(value);

/** References to precisely the covered server snapshot; never a second copy of tool content. */
export function sessionSummaryProvenance(
  snapshot: ContextSnapshot,
  throughSeq: number
): SessionSummaryProvenance {
  const covered = snapshot.sections.filter(
    (section) => section.seq >= 0 && section.seq <= throughSeq
  );
  const tools = sessionToolEvidence(covered);
  const sources: SessionSummaryProvenance['sources'][number][] = [];
  const seen = new Map<string, string>();
  const add = (key: string, source: SessionSummaryProvenance['sources'][number]) => {
    const encoded = JSON.stringify(source);
    if (seen.has(key)) {
      if (seen.get(key) !== encoded)
        throw new SessionError('invalid_request', '摘要来源证明冲突，原始记录已保留。');
      return;
    }
    seen.set(key, encoded);
    sources.push(source);
  };
  for (const section of covered) {
    if (section.role === 'summary') {
      const source = section.summarySource;
      if (!source?.sessionId || !source.itemId || !source.fingerprint)
        throw new SessionError('invalid_request', '历史摘要缺少来源证明，原始记录已保留。');
      add(`summary:${source.sessionId}:${source.itemId}`, {
        kind: 'summary',
        source: { ...source }
      });
    }
    if (section.role !== 'notice') continue;
    let wrapper: unknown;
    try {
      wrapper = JSON.parse(section.text);
    } catch {
      continue;
    }
    if (!record(wrapper)) continue;
    // A source wrapper with damaged trace data must not become an empty
    // provenance list while its fallback text is still summarized.
    if (!('trace' in wrapper)) continue;
    let trace: unknown = wrapper.trace;
    if (typeof trace === 'string') {
      try {
        trace = JSON.parse(trace);
      } catch {
        throw new SessionError('invalid_request', '工具记录缺少完整来源证明，原始记录已保留。');
      }
    }
    if (
      !record(trace) ||
      typeof trace.tool !== 'string' ||
      !tools.some(
        (entry) =>
          entry.reference === wrapper.traceReference &&
          entry.runId === trace.runId &&
          entry.callId === trace.callId &&
          entry.tool === trace.tool
      )
    )
      throw new SessionError('invalid_request', '工具记录缺少完整来源证明，原始记录已保留。');
  }
  for (const { reference, digest, tool, runId, callId } of tools)
    add(`tool:${reference}`, { kind: 'tool', reference, digest, tool, runId, callId });
  return { version: 'keeco-session-summary-provenance-v1', sourceDigest: snapshot.digest, sources };
}

/** Check the complete persisted graph before replacing readable history. This
 * establishes readable proof structure and capacity, never resource permission. */
export async function validateSummaryProvenanceBudget(
  root: SessionItemView,
  load: (source: SessionSummarySource) => Promise<SessionItemView | undefined>
): Promise<void> {
  const limits = SESSION_SUMMARY_PROVENANCE_LIMITS;
  const fail = (detail: string): never => {
    throw new SessionError('invalid_request', `摘要来源${detail}，原始记录已保留。`);
  };
  const nonempty = (value: unknown): value is string =>
    typeof value === 'string' && value.length > 0 && value.length <= 2048;
  let nodes = 0;
  let bytes = 0;
  const seen = new Map<string, SessionSummarySource>();
  const path = new Set<string>();
  const tools = new Map<string, string>();
  const visit = async (item: SessionItemView, depth: number): Promise<void> => {
    if (++nodes > limits.nodes || depth > limits.depth) fail('超过容量限制');
    if (path.has(item.itemId)) fail('存在循环');
    const payload = record(item.payload) ? item.payload : {};
    if (
      item.sessionId !== root.sessionId ||
      item.kind !== 'notice' ||
      item.parentItemId ||
      payload.compacted !== true ||
      typeof payload.summary !== 'string'
    )
      fail('记录不可验证');
    const fingerprint = sessionItemEvidence(item).fingerprint;
    const previous = seen.get(item.itemId);
    if (previous) {
      if (previous.fingerprint !== fingerprint) fail('记录已改变');
      return;
    }
    seen.set(item.itemId, { sessionId: item.sessionId, itemId: item.itemId, fingerprint });
    bytes += new TextEncoder().encode(JSON.stringify(item)).length;
    if (bytes > limits.bytes) fail('超过容量限制');
    if (payload.automatic === undefined || payload.automatic === false) return;
    const provenance = payload.summaryProvenance;
    if (
      payload.automatic !== true ||
      !record(provenance) ||
      provenance.version !== 'keeco-session-summary-provenance-v1' ||
      !nonempty(provenance.sourceDigest) ||
      provenance.sourceDigest !== payload.sourceDigest ||
      !Array.isArray(provenance.sources) ||
      provenance.sources.length > limits.nodes
    )
      fail('证明不完整');
    path.add(item.itemId);
    for (const entry of (provenance as SessionSummaryProvenance).sources) {
      if (!record(entry)) fail('证明不完整');
      if (entry.kind === 'summary') {
        const source = entry.source;
        if (
          !record(source) ||
          source.sessionId !== root.sessionId ||
          !nonempty(source.itemId) ||
          !nonempty(source.fingerprint)
        )
          fail('记录不可验证');
        // A new compaction cannot overwrite one of the items it references.
        if (source.itemId === root.itemId) fail('存在循环');
        if (nodes >= limits.nodes || depth >= limits.depth) fail('超过容量限制');
        const child = await load(source as SessionSummarySource);
        if (
          !child ||
          child.itemId !== source.itemId ||
          sessionItemEvidence(child).fingerprint !== source.fingerprint
        )
          fail('记录已改变');
        await visit(child!, depth + 1);
      } else if (
        entry.kind === 'tool' &&
        [entry.runId, entry.callId, entry.reference, entry.digest, entry.tool].every(nonempty)
      ) {
        if (++nodes > limits.nodes) fail('超过容量限制');
        const encoded = JSON.stringify(entry);
        if (tools.has(entry.reference) && tools.get(entry.reference) !== encoded) fail('证明冲突');
        tools.set(entry.reference, encoded);
      } else fail('证明不完整');
    }
    path.delete(item.itemId);
  };
  await visit(root, 0);
  // Recheck ancestors after awaited traversal; writing a reference to an item
  // that changed during validation would make the new summary unreadable.
  for (const source of seen.values()) {
    if (source.itemId === root.itemId) continue;
    const current = await load(source);
    if (!current || sessionItemEvidence(current).fingerprint !== source.fingerprint)
      fail('记录已改变');
  }
}
