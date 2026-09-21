/**
 * Global tag domain types (P21a), ported from the legacy Go
 * `tags/domain/tag.go`. Tags are platform-global, case-insensitively
 * de-duplicated display labels shared by models, agents and future surfaces.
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
  id: string;
  label: string;
  /** lower(trim(label)) — the global uniqueness key. */
  labelKey: string;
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

/** Legacy random id: 12 alphanumerics (schema CHECK ^[A-Za-z0-9]{12}$). */
const TAG_ID_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';

export function newTagId(randomBytes: (length: number) => Uint8Array): string {
  const bytes = randomBytes(12);
  let id = '';
  for (const byte of bytes) {
    id += TAG_ID_ALPHABET[byte % TAG_ID_ALPHABET.length];
  }
  return id;
}

export function tagLabelKey(label: string): string {
  return label.trim().toLowerCase();
}
