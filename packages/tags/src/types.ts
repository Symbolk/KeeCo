import type { AssetI18n } from '@keeco/contracts';
import { newEntityId } from '@keeco/ids';

/**
 * Global tag domain types (P21a), ported from the legacy Go
 * `tags/domain/tag.go`. Tags are platform-global entities addressed by ID. Display labels may
 * coincide and may change independently in either language.
 */

export type TagStatus = 'active' | 'disabled';

export const TAG_STATUSES: readonly TagStatus[] = ['active', 'disabled'];

export const TAG_TYPES = [
  'general',
  'official',
  'hot',
  'feature',
  'model',
  'agent',
  'context',
  'billing',
  'source',
  'custom'
] as const;

export type TagType = (typeof TAG_TYPES)[number];

export interface Tag {
  i18n?: AssetI18n | undefined;
  id: string;
  label: string;
  iconKey: string;
  avatarUrl: string;
  badge: string;
  colorTheme: string;
  colorHex: string;
  type: string;
  description: string;
  status: TagStatus;
  sortOrder: number;
  usageCount: number;
  createdAt: Date;
  updatedAt: Date;
}

export type TagsErrorKind =
  | 'invalid'
  | 'unauthenticated'
  | 'forbidden'
  | 'not_found'
  | 'conflict'
  | 'unavailable'
  | 'internal';

export const TAGS_ERROR_STATUS: Record<TagsErrorKind, number> = {
  invalid: 400,
  unauthenticated: 401,
  forbidden: 403,
  not_found: 404,
  conflict: 409,
  unavailable: 503,
  internal: 500
};

export type TagsErrorCode =
  | 'invalid_tag_input'
  | 'tags_actor_required'
  | 'tenant_context_required'
  | 'authentication_required'
  | 'platform_catalog_permission_required'
  | 'tags_permission_unavailable'
  | 'tag_conflict'
  | 'tag_not_found'
  | 'tags_unavailable';

/** Application error mirroring the legacy apperr envelope. */
export class TagsError extends Error {
  constructor(
    readonly kind: TagsErrorKind,
    readonly code: TagsErrorCode,
    message: string
  ) {
    super(message);
    this.name = 'TagsError';
  }
}

export function newTagId(_randomBytes: (length: number) => Uint8Array): string {
  return newEntityId();
}
