import { createHash, randomUUID } from 'node:crypto';
import { ZodError } from 'zod';
import { AgentPlatformError, type EditorDocument } from './types.js';

/** Keep invalid user definitions a domain validation failure at every authoring entry. */
export function parseAuthoringSpec<T>(value: unknown, parse: (input: unknown) => T): T {
  try {
    return parse(value);
  } catch (error) {
    if (!(error instanceof ZodError)) throw error;
    throw new AgentPlatformError(
      'agent_spec_not_valid',
      'draft specification does not match a supported schema'
    );
  }
}

/**
 * Pure authoring entity semantics (P12a), ported from the legacy Go
 * `agent/authoring.go`: trimming, idempotency pair validation, version CAS
 * preconditions, the editor zoom floor, and view digesting. Persistence is
 * the store port's job; these functions never touch I/O.
 */

export const newAgentId = () => `agt_${randomUUID().replace(/-/g, '').slice(0, 24)}`;
export const newDraftId = () => `drf_${randomUUID().replace(/-/g, '').slice(0, 24)}`;
export const newEditorDocumentId = () => `edoc_${randomUUID().replace(/-/g, '').slice(0, 24)}`;
export const newRevisionId = () => `rev_${randomUUID().replace(/-/g, '').slice(0, 24)}`;

// eslint-disable-next-line no-control-regex -- intentional: legacy key hygiene rejects control chars
const CONTROL_CHARS = /[\0-\x1f\x7f]/;

export function requireValues(...values: readonly string[]): void {
  for (const value of values) {
    if (value.trim() === '')
      throw new AgentPlatformError('agent_invalid', 'required value is empty');
  }
}

/**
 * Legacy WithCreateIdempotency: the pair is all-or-nothing, the key is
 * bounded and control-char free, the fingerprint is a sha256 content digest.
 */
export function validateCreateIdempotency(key: string | null, fingerprint: string | null): void {
  if (key === null && fingerprint === null) return;
  if (key === null || fingerprint === null)
    throw new AgentPlatformError(
      'agent_invalid',
      'create idempotency requires both key and fingerprint'
    );
  const trimmedKey = key.trim();
  if (
    trimmedKey === '' ||
    trimmedKey.length > 160 ||
    CONTROL_CHARS.test(trimmedKey) ||
    !/^sha256:[0-9a-f]{64}$/.test(fingerprint)
  )
    throw new AgentPlatformError('agent_invalid', 'invalid create idempotency pair');
}

export function assertVersion(expected: number, actual: number): void {
  if (expected !== actual)
    throw new AgentPlatformError(
      'agent_version_conflict',
      `expected version ${expected}, current is ${actual}`
    );
}

export const EDITOR_MIN_ZOOM = 0.01;

export function emptyEditorDocument(): EditorDocument {
  return {
    nodeViews: [],
    viewport: { x: 0, y: 0, zoom: 1 },
    collapsedGroupIds: [],
    nodeGroups: [],
    selectedElementIds: [],
    panel: { activePanel: '', leftCollapsed: false, rightCollapsed: false }
  };
}

export function assertEditorDocument(document: EditorDocument): void {
  if (document.viewport.zoom < EDITOR_MIN_ZOOM)
    throw new AgentPlatformError('agent_invalid', 'editor viewport zoom below 0.01');
}

/** Deep clone + sha256 of the stable view serialization (legacy editorDigest). */
export function editorViewDigest(document: EditorDocument): string {
  const clone = structuredClone(document);
  const json = JSON.stringify(clone, Object.keys(flattenKeys(clone)).sort());
  return `sha256:${createHash('sha256').update(json, 'utf8').digest('hex')}`;
}

function flattenKeys(value: unknown, into: Record<string, true> = {}): Record<string, true> {
  if (value !== null && typeof value === 'object') {
    for (const [key, nested] of Object.entries(value as Record<string, unknown>)) {
      into[key] = true;
      flattenKeys(nested, into);
    }
  }
  return into;
}
