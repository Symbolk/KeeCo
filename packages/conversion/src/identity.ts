import type { TargetKind } from './types.js';

/**
 * Deterministic conversion identities (P21e), ported from the legacy Go
 * `capabilityconversion/domain/identity.go`. These strings are the shared
 * contract between the construction brief, the authoring MCP write-back and
 * the product backfill lookup: retries must produce the same fingerprints.
 */

const MAX_CREATE_IDEMPOTENCY_KEY_LENGTH = 128;
const IDEMPOTENCY_KEY_PATTERN = /^[A-Za-z0-9:_-]+$/;

/** Accept a client create retry key. '' means the caller opted out. */
export function parseCreateIdempotencyKey(raw: string): string | null {
  const key = raw.trim();
  if (key === '') return '';
  if (key.length > MAX_CREATE_IDEMPOTENCY_KEY_LENGTH) return null;
  return IDEMPOTENCY_KEY_PATTERN.test(key) ? key : null;
}

/** Create retry key shared by the construction brief and MCP backfill. */
export function conversionCreateIdempotencyKey(jobId: string): string {
  const trimmed = jobId.trim();
  return trimmed === '' ? '' : `conversion:${trimmed}`;
}

/**
 * Skill project key shared by the construction brief and MCP backfill.
 * create_skill has no separate idempotency field, so the key carries it.
 */
export function conversionSkillKey(jobId: string): string {
  const lowered = jobId.trim().toLowerCase();
  let out = 'cvt-';
  for (const ch of lowered) {
    if ((ch >= 'a' && ch <= 'z') || (ch >= '0' && ch <= '9')) out += ch;
  }
  if (out.length < 8) return 'cvt-skill';
  return out.length > 48 ? out.slice(0, 48) : out;
}

/** Display name the construction brief and create fallback share. */
export function conversionProductName(prompt: string): string {
  const firstLine = prompt.split('\n')[0] ?? '';
  let name = firstLine.trim();
  const runes = Array.from(name);
  if (runes.length > 80) name = runes.slice(0, 80).join('');
  return name === '' ? '转化产物' : name;
}

/** Authoring MCP tool that writes a new draft for the target kind. */
export function createToolName(kind: TargetKind): string {
  switch (kind) {
    case 'agent':
      return 'create_agent';
    case 'skill':
      return 'create_skill';
    case 'workflow':
      return 'create_workflow';
    case 'plugin':
      return 'create_plugin';
  }
}

/** Idempotent collaboration command id for the construction start. */
export function conversionCollaborationCommandId(jobId: string): string {
  return `conversion-start:${jobId.trim()}`;
}

/** Idempotent collaboration request key: recovery re-driving a queued job
 * replays the SAME key, so a duplicate start is deduplicated by the
 * collaboration authority instead of starting a second run. */
export function conversionCollaborationRequestKey(jobId: string): string {
  return `conversion-run:${jobId.trim()}`;
}

export function conversionWriteOperationId(jobId: string): string {
  const trimmed = jobId.trim();
  return trimmed === '' ? '' : `conversion-write:${trimmed}`;
}

export function conversionWriteIdempotencyKey(kind: TargetKind, jobId: string): string {
  return kind === 'skill' ? conversionSkillKey(jobId) : conversionCreateIdempotencyKey(jobId);
}
