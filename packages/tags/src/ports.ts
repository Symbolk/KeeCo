import type { AssetI18n } from '@keeco/contracts';
import type { Tag } from './types.js';

/**
 * Consumer-owned ports for the global tag service (P21a), ported from the
 * legacy `tags/service/ports.go` plus the audit/permission ports this
 * migration requires.
 */

/** Canonical permission for mutating the platform-global tag catalog. */
export const PERMISSION_PLATFORM_CATALOG_MANAGE = 'platform.catalog.manage';
/** Canonical permission for reading workspace-wide catalogs (tag list). */
export const PERMISSION_WORKSPACE_ACCESS = 'workspace.access';

export type SortKey = 'sort_order' | 'label' | 'type' | 'status' | 'usage_count' | 'updated_at';
export type SortOrder = 'asc' | 'desc';

/** Database-neutral list query; offset is derived by the service, never transport input. */
export interface ListQuery {
  id?: string;
  page: number;
  pageSize: number;
  offset: number;
  search: string;
  type: string;
  status: string;
  sort: SortKey;
  order: SortOrder;
}

export interface ListResult {
  items: Tag[];
  total: number;
  /**
   * Usage sources that could NOT be read for this page (empty or omitted =
   * fully computed). Exposed so the transport can disclose partial counts
   * instead of presenting unread sources as usage of zero.
   */
  usageUnavailable?: readonly TagUsageSource[];
}

export interface CreateCommand {
  i18n?: AssetI18n | undefined;
  label: string;
  iconKey: string;
  avatarUrl: string;
  badge: string;
  colorTheme: string;
  colorHex: string;
  type: string;
  description: string;
  status: string;
  sortOrder: number;
}

/** Partial update: undefined means "not sent", explicit value (even '') means set. */
export interface UpdateCommand {
  i18n?: AssetI18n | undefined;
  label?: string;
  iconKey?: string;
  avatarUrl?: string;
  badge?: string;
  colorTheme?: string;
  colorHex?: string;
  type?: string;
  description?: string;
  status?: string;
  sortOrder?: number;
}

export interface TagsActor {
  tenantId: string;
  userId: string;
}

/** Opaque transaction handle shared by store and audit writes. */
export interface TagsTx {
  readonly tagsTx: 'tags-tx';
}

export interface TagStore {
  list(query: ListQuery): Promise<ListResult>;
  /** Active-only, deduplicated authoritative ID lookup. */
  listByIds(keys: readonly string[], tx?: TagsTx): Promise<Tag[]>;
  /** Create a separate entity; display names are never identity keys. */
  create(command: CreateCommand, tx?: TagsTx): Promise<Tag>;
  update(id: string, command: UpdateCommand, tx?: TagsTx): Promise<Tag>;
  delete(id: string, tx?: TagsTx): Promise<void>;
}

/**
 * Narrow reader consumed by other domains (model-gateway tagRefs projection)
 * — active tags for a set of authoritative IDs.
 */
export interface TagReader {
  listByIds(labels: readonly string[]): Promise<Tag[]>;
}

export interface TagsAuditEntry {
  tenantId: string;
  actorUserId: string;
  action: 'tag.create' | 'tag.update' | 'tag.delete';
  resourceId: string;
  payload: Record<string, unknown>;
  at: Date;
}

/** Persistent audit port; records join the domain transaction. */
export interface TagsAuditWriter {
  record(entry: TagsAuditEntry, tx?: TagsTx): Promise<void>;
}

export interface TagsTransactor {
  within<T>(work: (tx: TagsTx) => Promise<T>): Promise<T>;
}

export interface TagsPermissionQuery {
  tenantId: string;
  userId: string;
  permission: string;
}

export type TagsPermissionDecision = 'allow' | 'deny';

/**
 * Authoritative permission port (workspace.access for list,
 * platform.catalog.manage for mutations). Never defaults to allow: no
 * injected port is an unavailable rejection, and a throwing implementation
 * is a dependency failure that must reject the request.
 */
export interface TagsPermissionPort {
  authorize(query: TagsPermissionQuery): Promise<TagsPermissionDecision>;
}

export type TagUsageSource = 'models' | 'agents';

export interface TagUsageSnapshot {
  /** Usage counts keyed by EXACT tag label (legacy = ANY(array) match). */
  counts: ReadonlyMap<string, number>;
  /** Sources that actually contributed to this snapshot. */
  sources: readonly TagUsageSource[];
  /** Sources that could not be read because the wiring is not released. */
  unavailable: readonly TagUsageSource[];
}

/**
 * Narrow reference-count reader. Legacy usageCount = non-deleted models whose
 * model_types/model_features contain the label + agent catalog rows tagged
 * with it. One call aggregates every requested label — a list page must not
 * trigger one full scan per tag.
 */
export interface TagUsageReader {
  usageByIds(labels: readonly string[]): Promise<TagUsageSnapshot>;
}

/** Explicitly-unavailable reader for sources whose wiring is not released. */
export class UnavailableTagUsageReader implements TagUsageReader {
  constructor(private readonly unavailableSources: readonly TagUsageSource[]) {}

  async usageByIds(): Promise<TagUsageSnapshot> {
    return { counts: new Map(), sources: [], unavailable: this.unavailableSources };
  }
}
