/**
 * Memory store domain (P16 batch 1), ported from the legacy Go `memory`
 * module: per-tenant named memory-store configurations. Note the legacy
 * surface is a configuration registry (name/description/scope/config/
 * enabled), not individual memory entries.
 */

export type MemoryErrorCode =
  | 'memory_name_required'
  | 'tenant_context_required'
  | 'resource_not_found'
  | 'resource_conflict'
  | 'memory_unavailable'
  // Core memory (P16 batch 2), legacy apperr codes.
  | 'core_memory_unavailable'
  | 'core_memory_invalid_document'
  | 'core_memory_invalid_guide'
  | 'core_memory_self_invalid'
  | 'core_memory_self_not_found'
  | 'core_memory_update_invalid'
  | 'core_memory_target_invalid'
  | 'core_memory_not_found'
  | 'core_memory_edit_forbidden'
  | 'core_memory_write_empty'
  | 'core_memory_already_initialized'
  | 'core_memory_revision_conflict'
  | 'agent_memory_update_invalid'
  | 'agent_memory_revision_conflict'
  | 'collaboration_memory_update_invalid'
  | 'collaboration_memory_consolidation_invalid'
  | 'collaboration_memory_revision_conflict'
  | 'collaboration_not_found'
  | 'collaboration_membership_required';

export class MemoryError extends Error {
  constructor(
    readonly code: MemoryErrorCode,
    message: string,
    options?: { cause?: unknown }
  ) {
    super(message, options);
    this.name = 'MemoryError';
  }
}

/** Legacy domain scopes; ScopeTenant is the default. */
export const MEMORY_SCOPES = ['tenant', 'agent', 'user'] as const;
export type MemoryScope = (typeof MEMORY_SCOPES)[number];
export const MEMORY_DEFAULT_SCOPE: MemoryScope = 'tenant';

/** Legacy domain.Store. */
export interface MemoryStoreRecord {
  readonly id: string;
  readonly tenantId: string;
  readonly name: string;
  readonly description: string;
  readonly scope: string;
  readonly config: Record<string, unknown>;
  readonly enabled: boolean;
  readonly createdAt: Date;
  readonly updatedAt: Date;
}

/** Legacy service.CreateCommand. */
export interface CreateMemoryStore {
  readonly name: string;
  readonly description: string;
  readonly scope: string;
  readonly config: Record<string, unknown>;
}

/**
 * Legacy service.UpdateCommand: pointer semantics — an absent field keeps the
 * stored value; a present field replaces it.
 */
export interface UpdateMemoryStore {
  readonly name?: string;
  readonly description?: string;
  readonly scope?: string;
  readonly config?: Record<string, unknown>;
  readonly enabled?: boolean;
}
