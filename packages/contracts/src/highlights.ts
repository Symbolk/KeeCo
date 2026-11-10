/**
 * Highlights (重点) — browser-safe contracts for the marking domain
 * (docs/plans/2026-10-11-highlights-design.md §9).
 *
 * One Highlight entity expresses every content type. Actor fields never
 * appear in request bodies: the server assigns the authenticated human (or
 * the internal discovery stream) — a client can never claim `human`.
 */

import { z } from 'zod';

export const highlightTypeSchema = z.enum([
  'memory_change',
  'authorization',
  'decision',
  'observation',
  'quote',
  'file',
  'milestone'
]);
export type HighlightType = z.infer<typeof highlightTypeSchema>;

export const highlightScopeSchema = z.enum(['session', 'project', 'personal']);
export type HighlightScope = z.infer<typeof highlightScopeSchema>;

export const highlightSourceKindSchema = z.enum([
  'session_item',
  'memory_record',
  'tool_approval',
  'artifact_version',
  'session'
]);
export type HighlightSourceKind = z.infer<typeof highlightSourceKindSchema>;

/** Where a highlight came from, as the UI shows it (server-computed). */
export interface HighlightSourceView {
  kind: HighlightSourceKind;
  id: string;
  /** Session the source lives in, when it belongs to one. */
  sessionId: string | null;
  /** Project the source's session belongs to, when applicable. */
  projectId: string | null;
  /** True when the source can still be opened; false = 来源已不可用. */
  available: boolean;
  label?: string;
  memoryScope?: { kind: string; id: string };
  locator: {
    itemId?: string;
    quote?: string;
    prefix?: string;
    suffix?: string;
    versionRef?: string;
    /** artifact_version sources: which session file to open. */
    resourceId?: string;
  } | null;
}

export interface HighlightView {
  id: string;
  scope: { kind: HighlightScope; id: string };
  type: HighlightType;
  actor: {
    kind: 'human' | 'system';
    id: string;
    task: string | null;
    name?: string;
    isMe?: boolean;
  };
  title: string;
  note: string | null;
  reason: string | null;
  /** Null when the source is unavailable (derived text is suppressed). */
  excerpt: string | null;
  source: HighlightSourceView;
  /** The fact as it stood when marked; later state lives in currentStatus. */
  occurrence: Record<string, unknown> | null;
  /** Re-derived live state, e.g. an authorization's 当前 status. */
  currentStatus: string | null;
  status: 'active' | 'dismissed';
  /** Optimistic-concurrency token for edit (expectedRevision). */
  revision: number;
  /** Whether the excerpt still matches its source exactly. */
  excerptDrifted: boolean | null;
  evidence?: { itemId: string; text: string; role: string }[];
  featured: boolean;
  hiddenForMe: boolean;
  pinnedForMe: boolean;
  featureProjectId?: string | null;
  canDismiss: boolean;
  canEdit: boolean;
  canFeature: boolean;
  createdAt: string;
  updatedAt: string;
  dismissedAt: string | null;
}

// ---- Commands ---------------------------------------------------------------------------

export const createHighlightSchema = z.strictObject({
  scope: z.discriminatedUnion('kind', [
    z.strictObject({ kind: z.literal('session'), sessionId: z.string().min(1).max(128) }),
    z.strictObject({ kind: z.literal('project'), projectId: z.string().min(1).max(128) }),
    z.strictObject({ kind: z.literal('personal') })
  ]),
  type: highlightTypeSchema,
  source: z.discriminatedUnion('kind', [
    z.strictObject({
      kind: z.literal('session_item'),
      sessionId: z.string().min(1).max(128),
      itemId: z.string().min(1).max(128),
      /** Exact selected text; the server verifies it against the stored item. */
      quote: z.string().min(1).max(8000).optional(),
      prefix: z.string().max(200).optional(),
      suffix: z.string().max(200).optional()
    }),
    z.strictObject({
      kind: z.literal('artifact_version'),
      sessionId: z.string().min(1).max(128),
      resourceId: z.string().min(1).max(128),
      versionRef: z.string().min(1).max(256)
    }),
    z.strictObject({
      kind: z.literal('memory_record'),
      scopeKind: z.enum(['personal', 'project']),
      scopeId: z.string().min(1).max(128)
    })
  ]),
  title: z.string().trim().min(1).max(200).optional(),
  note: z.string().trim().max(2000).optional()
});
export type CreateHighlight = z.infer<typeof createHighlightSchema>;

export const editHighlightSchema = z.strictObject({
  expectedRevision: z.number().int().positive(),
  title: z.string().trim().min(1).max(200).optional(),
  note: z.string().trim().max(2000).nullable().optional()
});
export type EditHighlight = z.infer<typeof editHighlightSchema>;

// ---- Queries ----------------------------------------------------------------------------

export const highlightListQuerySchema = z.strictObject({
  /** all | mine (human-marked) | system */
  origin: z.enum(['all', 'mine', 'system']).optional(),
  type: highlightTypeSchema.optional(),
  projectId: z.string().min(1).max(128).optional(),
  q: z.string().max(200).optional(),
  includeDismissed: z.boolean().optional(),
  status: z.enum(['active', 'dismissed', 'all']).optional(),
  hidden: z.enum(['visible', 'hidden', 'all']).optional(),
  limit: z.number().int().min(1).max(100).optional(),
  cursor: z.string().max(1000).optional()
});
export type HighlightListQuery = z.infer<typeof highlightListQuerySchema>;

export interface HighlightListPage {
  highlights: HighlightView[];
  total: number;
  nextCursor: string | null;
}

export interface HighlightsDiscoveryStatus {
  memory: { status: 'ok' | 'failed' | 'pending'; updatedAt: string | null };
  approvals: { status: 'ok' | 'failed' | 'pending'; updatedAt: string | null };
  semantic: { status: 'ok' | 'failed' | 'pending' | 'disabled'; updatedAt: string | null };
}
