/**
 * Memory workbench domain (P16 batch 5), ported from the legacy Go
 * `memoryworkbench/domain`: user-scoped imported memory items with content
 * digests, import batches, plugin sync status and push-attempt bookkeeping.
 */
import { createHash } from 'node:crypto';

export type MemoryWorkbenchErrorCode =
  | 'memory_workbench_invalid'
  | 'memory_workbench_item_not_found'
  | 'memory_workbench_conflict'
  | 'memory_workbench_storage_unavailable'
  | 'memory_workbench_plugin_unavailable'
  | 'memory_workbench_unavailable'
  | 'memory_workbench_principal_required';

export class MemoryWorkbenchError extends Error {
  constructor(
    readonly code: MemoryWorkbenchErrorCode,
    message: string,
    options?: { cause?: unknown }
  ) {
    super(message, options);
    this.name = 'MemoryWorkbenchError';
  }
}

/** Legacy domain.Link. */
export interface MemoryItemLink {
  readonly to: string;
  readonly rel: string;
}

/** Legacy domain.PushAttempt. */
export interface MemoryPushAttempt {
  readonly id: string;
  readonly itemId: string;
  readonly pluginId: string;
  readonly status: string;
  readonly sessionId: string;
  readonly error: string;
  readonly startedAt: Date;
  readonly finishedAt: Date | null;
}

/** Legacy domain.MemoryItem. */
export interface MemoryWorkbenchItem {
  id: string;
  occurredAt: Date | null;
  title: string;
  summary: string;
  source: string;
  kind: string;
  sessionId: string;
  sourcePath: string;
  rawMarkdown: string;
  links: MemoryItemLink[];
  pluginStatus: string;
  sourceChannel: string;
  attachmentCount: number;
  trajectoryCount: number;
  revision: number;
  updatedAt: Date;
  contentDigest: string;
  importBatchId: string;
  latestPush: MemoryPushAttempt | null;
}

/** Legacy domain.QueryFilter. */
export interface MemoryItemQueryFilter {
  readonly source: string;
  readonly kind: string;
  readonly pluginStatus: string;
  readonly keyword: string;
  readonly from: Date | null;
  readonly to: Date | null;
}

/** Legacy domain.GraphNode / GraphEdge / Graph. */
export interface MemoryGraphNode {
  readonly id: string;
  readonly title: string;
  readonly kind: string;
  readonly source: string;
  readonly occurredAt: Date | null;
}
export interface MemoryGraphEdge {
  readonly from: string;
  readonly to: string;
  readonly rel: string;
}
export interface MemoryGraph {
  nodes: MemoryGraphNode[];
  edges: MemoryGraphEdge[];
}

/**
 * Legacy domain.ImportDigest. Byte-compatible with Go's encoding/json output
 * for the domain struct: keys in struct declaration order (capitalized),
 * time as RFC3339Nano in UTC, Go's HTML escaping (& < > U+2028 U+2029), and
 * the bookkeeping fields zeroed before hashing.
 */
export function memoryImportDigest(item: MemoryWorkbenchItem): string {
  const links = (item.links ?? []).map((link) => ({ To: link.to, Rel: link.rel }));
  const canonical = {
    ID: item.id,
    OccurredAt: item.occurredAt ? goTimeRFC3339Nano(item.occurredAt) : null,
    Title: item.title,
    Summary: item.summary,
    Source: item.source,
    Kind: item.kind,
    SessionID: item.sessionId,
    SourcePath: item.sourcePath,
    RawMarkdown: item.rawMarkdown,
    Links: links,
    PluginStatus: '',
    SourceChannel: item.sourceChannel,
    AttachmentCount: item.attachmentCount,
    TrajectoryCount: item.trajectoryCount,
    Revision: 0,
    UpdatedAt: '0001-01-01T00:00:00Z',
    ContentDigest: '',
    ImportBatchID: '',
    LatestPush: null
  };
  return `sha256:${createHash('sha256').update(goJSON(canonical)).digest('hex')}`;
}

/** Go time.Time.MarshalJSON: RFC3339Nano in UTC with trailing fractional
 * zeros trimmed (JS Date carries millisecond precision only). */
export function goTimeRFC3339Nano(value: Date): string {
  const iso = value.toISOString(); // 2026-07-07T10:43:25.123Z
  const [head, fraction] = iso.replace('Z', '').split('.');
  if (!fraction) return `${head}Z`;
  const trimmed = fraction.replace(/0+$/, '');
  return trimmed === '' ? `${head}Z` : `${head}.${trimmed}Z`;
}

/** Go encoding/json string escaping beyond JSON.stringify: HTML characters
 * and the JS line separators. */
function goJSON(value: unknown): string {
  return JSON.stringify(value)
    .replace(/&/g, '\\u0026')
    .replace(/</g, '\\u003c')
    .replace(/>/g, '\\u003e')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029');
}
