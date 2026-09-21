/**
 * Core-memory domain (P16 batch 2), ported from the legacy Go
 * `sharedkernel/corememory` package: the small, stable JSON document contract
 * shared by the owning identity, agent and collaboration stores, plus the
 * Skill guide compose/digest helpers. Behaviour (decode rules, rune limits,
 * digest format, compose separators) is byte-aligned with the legacy
 * implementation.
 */
import { createHash } from 'node:crypto';
import { MemoryError } from './types.js';
import { CORE_MEMORY_GUIDE_INSTRUCTION, CORE_MEMORY_GUIDE_REFERENCES } from './guide-content.js';

export const CORE_MEMORY_MAX_TEXT_RUNES = 131072;

export const CORE_MEMORY_ENTITY_TYPES = [
  'tenant',
  'team',
  'user',
  'agent',
  'collaboration'
] as const;
export type CoreMemoryEntityType = (typeof CORE_MEMORY_ENTITY_TYPES)[number];

export const CORE_MEMORY_SECTIONS = ['text', 'private'] as const;
export type CoreMemorySection = (typeof CORE_MEMORY_SECTIONS)[number];

/** Legacy corememory.Value (jsonb document). */
export interface CoreMemoryValue {
  readonly text: string;
  readonly private: string;
  readonly revision: number;
  readonly updatedAt?: string;
  readonly consolidationDigest?: string;
}

/** Legacy corememory.Document. */
export interface CoreMemoryDocument {
  readonly entityType: CoreMemoryEntityType;
  readonly entityId: string;
  readonly label: string;
  readonly createdBy: string;
  readonly memory: CoreMemoryValue;
}

/** Legacy corememory.IdentitySnapshot. */
export interface CoreMemoryIdentitySnapshot {
  readonly tenant: CoreMemoryDocument;
  readonly teams: readonly CoreMemoryDocument[];
  readonly users: readonly CoreMemoryDocument[];
}

/** Legacy corememory.UpdateRequest. */
export interface CoreMemoryUpdateRequest {
  readonly tenantId: string;
  readonly entityType: CoreMemoryEntityType;
  readonly entityId: string;
  readonly section: CoreMemorySection;
  readonly text: string;
  readonly expectedRevision: number;
  readonly updatedBy: string;
  readonly updatedAt: Date;
}

/** Legacy corememory.ConsolidationRequest. */
export interface CoreMemoryConsolidationRequest {
  readonly tenantId: string;
  readonly entityId: string;
  readonly text: string;
  readonly expectedRevision: number;
  readonly consolidationDigest: string;
  readonly updatedAt: Date;
}

const runeLength = (value: string): number => [...value].length;

const SHA256_DIGEST_PATTERN = /^sha256:[0-9a-f]{64}$/;

export function isValidSha256Digest(value: string): boolean {
  return SHA256_DIGEST_PATTERN.test(value);
}

/**
 * Legacy corememory.Decode: `raw` is the parsed jsonb document. Key presence
 * matters exactly like the legacy raw-bytes check — a document without the
 * "text" key (or without "private" when privateRequired) is invalid even when
 * every present value would pass.
 */
export function decodeCoreMemoryValue(raw: unknown, privateRequired: boolean): CoreMemoryValue {
  const invalid = (): never => {
    throw new MemoryError('core_memory_invalid_document', 'Core memory document is invalid.');
  };
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) invalid();
  const record = raw as Record<string, unknown>;
  if (!('text' in record)) invalid();
  if (privateRequired && !('private' in record)) invalid();
  const text = record['text'];
  const privateText = record['private'];
  const revision = record['revision'];
  const updatedAt = record['updatedAt'];
  const consolidationDigest = record['consolidationDigest'];
  if (typeof text !== 'string') invalid();
  if (privateText !== undefined && typeof privateText !== 'string') invalid();
  if (typeof revision !== 'number' || !Number.isInteger(revision) || revision < 1) invalid();
  if (updatedAt !== undefined && typeof updatedAt !== 'string') invalid();
  if (consolidationDigest !== undefined && typeof consolidationDigest !== 'string') invalid();
  const value = record as {
    text: string;
    private?: string;
    revision: number;
    updatedAt?: string;
    consolidationDigest?: string;
  };
  if (runeLength(value.text) > CORE_MEMORY_MAX_TEXT_RUNES) invalid();
  if (value.private !== undefined && runeLength(value.private) > CORE_MEMORY_MAX_TEXT_RUNES)
    invalid();
  if (
    value.consolidationDigest !== undefined &&
    value.consolidationDigest !== '' &&
    !isValidSha256Digest(value.consolidationDigest)
  )
    invalid();
  return {
    text: value.text,
    private: value.private ?? '',
    revision: value.revision,
    ...(typeof value.updatedAt === 'string' && value.updatedAt !== ''
      ? { updatedAt: value.updatedAt }
      : {}),
    ...(typeof value.consolidationDigest === 'string' && value.consolidationDigest !== ''
      ? { consolidationDigest: value.consolidationDigest }
      : {})
  };
}

/** Legacy corememory.ValidUpdate. */
export function isValidCoreMemoryUpdate(request: CoreMemoryUpdateRequest): boolean {
  return (
    request.tenantId.trim() !== '' &&
    request.entityId.trim() !== '' &&
    (request.section === 'text' || request.section === 'private') &&
    request.expectedRevision > 0 &&
    request.updatedAt.getTime() > 0 &&
    runeLength(request.text) <= CORE_MEMORY_MAX_TEXT_RUNES
  );
}

/** Legacy corememory.ValidConsolidation. */
export function isValidCoreMemoryConsolidation(request: CoreMemoryConsolidationRequest): boolean {
  return (
    request.tenantId.trim() !== '' &&
    request.entityId.trim() !== '' &&
    request.expectedRevision > 0 &&
    request.updatedAt.getTime() > 0 &&
    runeLength(request.text) <= CORE_MEMORY_MAX_TEXT_RUNES &&
    isValidSha256Digest(request.consolidationDigest)
  );
}

/** Legacy corememory.IdentityStore port. */
export interface CoreMemoryIdentityStore {
  snapshot(
    tenantId: string,
    viewerUserId: string,
    userIds: readonly string[]
  ): Promise<CoreMemoryIdentitySnapshot>;
  update(request: CoreMemoryUpdateRequest): Promise<CoreMemoryDocument>;
}

/** Legacy corememory.AgentStore port. */
export interface CoreMemoryAgentStore {
  snapshot(tenantId: string, principalIds: readonly string[]): Promise<CoreMemoryDocument[]>;
  update(request: CoreMemoryUpdateRequest): Promise<CoreMemoryDocument>;
}

export const CORE_MEMORY_REFERENCE_AGENT = 'references/agent.md';
export const CORE_MEMORY_REFERENCE_COLLABORATION = 'references/collaboration.md';
export const CORE_MEMORY_REFERENCE_TEAM = 'references/team.md';
export const CORE_MEMORY_REFERENCE_TENANT = 'references/tenant.md';
export const CORE_MEMORY_REFERENCE_USER_PRIVATE = 'references/user-private.md';
export const CORE_MEMORY_REFERENCE_USER_PUBLIC = 'references/user-public.md';

const REQUIRED_GUIDE_REFERENCES = [
  CORE_MEMORY_REFERENCE_AGENT,
  CORE_MEMORY_REFERENCE_COLLABORATION,
  CORE_MEMORY_REFERENCE_TEAM,
  CORE_MEMORY_REFERENCE_TENANT,
  CORE_MEMORY_REFERENCE_USER_PRIVATE,
  CORE_MEMORY_REFERENCE_USER_PUBLIC
] as const;

/**
 * Legacy corememory.Guide: the canonical Core Memory Skill instruction with
 * its type-specific references. Instances are immutable after construction.
 */
export class CoreMemoryGuide {
  private constructor(
    private readonly instruction: string,
    private readonly references: Readonly<Record<string, string>>
  ) {}

  /** Legacy corememory.NewGuide. */
  static create(instruction: string, references: Record<string, string>): CoreMemoryGuide {
    const trimmed: Record<string, string> = {};
    for (const [path, body] of Object.entries(references)) {
      const key = path.trim();
      if (key === '')
        throw new MemoryError('core_memory_invalid_guide', 'Core memory guide is invalid.');
      trimmed[key] = body.trim();
    }
    const guide = new CoreMemoryGuide(instruction.trim(), Object.freeze(trimmed));
    if (!guide.valid())
      throw new MemoryError('core_memory_invalid_guide', 'Core memory guide is invalid.');
    return guide;
  }

  valid(): boolean {
    if (this.instruction === '') return false;
    if (Object.keys(this.references).length !== REQUIRED_GUIDE_REFERENCES.length) return false;
    return REQUIRED_GUIDE_REFERENCES.every((path) => (this.references[path] ?? '').trim() !== '');
  }

  /**
   * Legacy Guide.Compose: concatenates the main Skill with only the requested
   * references, in caller order, each emitted once, "\n\n---\n\n" separated.
   */
  compose(...referencePaths: readonly string[]): string {
    if (!this.valid())
      throw new MemoryError('core_memory_invalid_guide', 'Core memory guide is invalid.');
    const parts = [this.instruction];
    const seen = new Set<string>();
    for (const rawPath of referencePaths) {
      const path = rawPath.trim();
      if (seen.has(path)) continue;
      const reference = this.references[path];
      if (reference === undefined)
        throw new MemoryError('core_memory_invalid_guide', 'Core memory guide is invalid.');
      seen.add(path);
      parts.push(reference);
    }
    return parts.join('\n\n---\n\n');
  }

  /** Legacy Guide.Digest. */
  digest(...referencePaths: readonly string[]): string {
    const composed = this.compose(...referencePaths);
    return 'sha256:' + createHash('sha256').update(composed, 'utf8').digest('hex');
  }
}

/** Legacy corememory.ReferencePath. */
export function coreMemoryReferencePath(entityType: string, section: string): string | null {
  if (section === 'private')
    return entityType === 'user' ? CORE_MEMORY_REFERENCE_USER_PRIVATE : null;
  if (section !== 'text') return null;
  switch (entityType) {
    case 'tenant':
      return CORE_MEMORY_REFERENCE_TENANT;
    case 'team':
      return CORE_MEMORY_REFERENCE_TEAM;
    case 'user':
      return CORE_MEMORY_REFERENCE_USER_PUBLIC;
    case 'agent':
      return CORE_MEMORY_REFERENCE_AGENT;
    case 'collaboration':
      return CORE_MEMORY_REFERENCE_COLLABORATION;
    default:
      return null;
  }
}

/**
 * The bundled guide, loaded from the ported memory.core-memory Skill seed
 * (guide-content.ts). Equivalent to the legacy seed.LoadCoreMemoryGuide().
 */
export function loadBundledCoreMemoryGuide(): CoreMemoryGuide {
  return CoreMemoryGuide.create(CORE_MEMORY_GUIDE_INSTRUCTION, {
    ...CORE_MEMORY_GUIDE_REFERENCES
  });
}
