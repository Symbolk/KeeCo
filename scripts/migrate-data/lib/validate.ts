// Ledger validation. Given the committed ledger JSON files and an explicit
// source root, rebuilds the expected ledgers and enforces:
//
//  1. structural shape and vocabulary (dispositions/statuses/provenance) —
//     malformed input becomes explainable violations, never TypeErrors;
//  2. unique stable IDs within and across files;
//  3. entries sorted by ID (unstable ordering is a defect);
//  4. exact reproducibility: committed JSON must equal scan(source)+overrides
//     byte for byte — catches tampered digests, hand-edited rows and stale
//     ledgers after source drift;
//  5. evidence anchors: required for evidence-bearing statuses, restricted to
//     the declared checkout (no `..` escapes, no symlink escapes);
//  6. explicit scopes are non-empty (a silently emptied scope fails);
//  7. no 'retired' status — M01a may only propose retirement.
//
// Unresolved entries are allowed but must carry recorded open questions; a
// missing row for a scan candidate is never allowed.

import { existsSync, realpathSync, statSync } from 'node:fs';
import path from 'node:path';
import type { LedgerEntry, LedgerFile, LedgerLayer, Violation } from './types';
import { EVIDENCE_REQUIRED_STATUSES } from './types';

export interface ValidatePaths {
  /** KeeCo checkout root used to resolve repo:/test: evidence anchors. */
  readonly checkoutRoot: string;
}

const DISPOSITIONS = new Set(['migrate', 'replace', 'archive', 'retire-proposed', 'unresolved']);
const STATUSES = new Set([
  'discovered',
  'mapped',
  'implemented',
  'fixture-verified',
  'isolated-rehearsed',
  'production-verified',
  'retired'
]);

interface ShapeEntry {
  readonly id: string;
  readonly sourceDigest: string | null;
  readonly ledger: Partial<LedgerLayer> | null;
}

/** Defensive per-entry extraction: never trusts the committed JSON's shape. */
function shapeOf(entry: unknown): ShapeEntry | { violation: Violation } {
  if (typeof entry !== 'object' || entry === null) {
    return { violation: { code: 'ENTRY_SHAPE', message: 'entry is not an object' } };
  }
  const record = entry as Record<string, unknown>;
  if (typeof record['id'] !== 'string' || record['id'] === '') {
    return { violation: { code: 'ENTRY_ID', message: 'entry has no string id' } };
  }
  const source = record['source'];
  const sourceDigest =
    typeof source === 'object' &&
    source !== null &&
    typeof (source as Record<string, unknown>)['digest'] === 'string'
      ? ((source as Record<string, unknown>)['digest'] as string)
      : null;
  const ledger = record['ledger'];
  const ledgerLayer =
    typeof ledger === 'object' && ledger !== null ? (ledger as Partial<LedgerLayer>) : null;
  return { id: record['id'], sourceDigest, ledger: ledgerLayer };
}

export function validateLedgerFileJson(
  scope: string,
  parsed: unknown,
  expected: LedgerFile,
  paths: ValidatePaths
): Violation[] {
  const violations: Violation[] = [];
  if (
    typeof parsed !== 'object' ||
    parsed === null ||
    !Array.isArray((parsed as Record<string, unknown>)['entries'])
  ) {
    return [
      {
        code: 'LEDGER_SHAPE',
        message: `${scope}: not a ledger JSON object (entries array missing)`
      }
    ];
  }
  const record = parsed as Record<string, unknown>;
  const entries = record['entries'] as unknown[];
  const sourceSummary = record['sourceSummary'];
  if (typeof sourceSummary !== 'object' || sourceSummary === null) {
    violations.push({
      code: 'LEDGER_SHAPE',
      message: `${scope}: sourceSummary missing or not an object`
    });
  }

  // Vocabulary and structure per entry (checked on the committed file, so a
  // hand edit introducing an invalid status is caught even before diffing).
  const shaped: { id: string; sourceDigest: string | null; layer: Partial<LedgerLayer> | null }[] =
    [];
  entries.forEach((entry, index) => {
    const shape = shapeOf(entry);
    if ('violation' in shape) {
      violations.push({
        code: shape.violation.code,
        message: `${scope}[${index}]: ${shape.violation.message}`
      });
      return;
    }
    const at = `${scope}[${index}] ${shape.id}`;
    if (shape.sourceDigest === null) {
      violations.push({
        code: 'ENTRY_SOURCE',
        message: `${at}: source digest missing`,
        entryId: shape.id
      });
    }
    const layer = shape.ledger;
    if (layer === null) {
      violations.push({
        code: 'ENTRY_LEDGER',
        message: `${at}: ledger layer missing`,
        entryId: shape.id
      });
    } else {
      if (typeof layer.disposition !== 'string' || !DISPOSITIONS.has(layer.disposition)) {
        violations.push({
          code: 'LEDGER_DISPOSITION',
          message: `${at}: unknown disposition ${String(layer.disposition)}`,
          entryId: shape.id
        });
      }
      if (typeof layer.status !== 'string' || !STATUSES.has(layer.status)) {
        violations.push({
          code: 'LEDGER_STATUS',
          message: `${at}: unknown status ${String(layer.status)}`,
          entryId: shape.id
        });
      }
      if (typeof layer.rationale !== 'string' || layer.rationale === '') {
        violations.push({
          code: 'LEDGER_RATIONALE',
          message: `${at}: rationale missing`,
          entryId: shape.id
        });
      }
      if (
        layer.provenance !== undefined &&
        layer.provenance !== 'scan-default' &&
        layer.provenance !== 'manual'
      ) {
        violations.push({
          code: 'LEDGER_PROVENANCE',
          message: `${at}: unknown provenance ${String(layer.provenance)}`,
          entryId: shape.id
        });
      }
      if (layer.status === 'retired') {
        violations.push({
          code: 'RETIRE_NOT_AUTHORIZED',
          message: `${at}: retirement cannot be approved in this batch (propose 'retire-proposed' instead)`,
          entryId: shape.id
        });
      }
      if (
        !Array.isArray(layer.openQuestions) ||
        layer.openQuestions.some((q) => typeof q !== 'string')
      ) {
        violations.push({
          code: 'LEDGER_OPEN_QUESTIONS',
          message: `${at}: openQuestions must be an array of strings`,
          entryId: shape.id
        });
      } else if (layer.disposition === 'unresolved' && layer.openQuestions.length === 0) {
        violations.push({
          code: 'UNRESOLVED_UNEXPLAINED',
          message: `${at}: unresolved without recorded open questions`,
          entryId: shape.id
        });
      }
      const statusRequiresEvidence =
        typeof layer.status === 'string' &&
        EVIDENCE_REQUIRED_STATUSES.includes(layer.status as never);
      if (statusRequiresEvidence) {
        const evidence = layer.evidence;
        if (!Array.isArray(evidence) || evidence.some((anchor) => typeof anchor !== 'string')) {
          violations.push({
            code: 'EVIDENCE_SHAPE',
            message: `${at}: status ${String(layer.status)} requires evidence as an array of strings`,
            entryId: shape.id
          });
        } else {
          if (evidence.length === 0) {
            violations.push({
              code: 'EVIDENCE_MISSING',
              message: `${at}: status ${String(layer.status)} requires at least one evidence anchor`,
              entryId: shape.id
            });
          }
          for (const anchor of evidence) {
            const violation = checkAnchor(anchor, paths, at, shape.id);
            if (violation !== null) violations.push(violation);
          }
        }
      }
    }
    shaped.push({ id: shape.id, sourceDigest: shape.sourceDigest, layer });
  });

  // Sortedness (stable ordering contract).
  for (let index = 1; index < shaped.length; index += 1) {
    const previous = shaped[index - 1]?.id ?? '';
    const current = shaped[index]?.id ?? '';
    if (previous >= current) {
      violations.push({
        code: 'ORDER_UNSTABLE',
        message: `${scope}: entries not strictly sorted at index ${index} (${previous} >= ${current})`,
        entryId: current
      });
    }
  }

  // Scope must not be silently emptied.
  if (entries.length === 0) {
    violations.push({
      code: 'SCOPE_EMPTIED',
      message: `${scope}: explicit scope has zero entries — missing coverage is not accepted silently`
    });
  }

  // Exact reproducibility against scan(source)+overrides. The date stamp is
  // provenance, not content, so it is dropped before comparing.
  if (typeof sourceSummary === 'object' && sourceSummary !== null) {
    if (
      JSON.stringify(canonicalLedger(parsed as LedgerFile)) !==
      JSON.stringify(canonicalLedger(expected))
    ) {
      violations.push(...diffLedgers(scope, shaped, expected));
    }
  }
  return violations;
}

function canonicalLedger(file: LedgerFile): LedgerFile {
  return { ...file, sourceSummary: { ...file.sourceSummary, scannedAtNote: '' } };
}

/**
 * Evidence anchors resolve inside the declared checkout only: '..' segments
 * are rejected lexically and the anchor's real path must stay within the
 * checkout's real path, so neither `repo:../../...` nor an escaping symlink
 * can make an outside file masquerade as repo evidence.
 */
function checkAnchor(
  anchor: string,
  paths: ValidatePaths,
  at: string,
  entryId: string
): Violation | null {
  const prefixes = ['repo:', 'test:'];
  const prefix = prefixes.find((candidate) => anchor.startsWith(candidate));
  if (prefix !== undefined) {
    const relative = anchor.slice(prefix.length);
    if (relative === '') {
      return { code: 'EVIDENCE_DANGLING', message: `${at}: empty evidence anchor`, entryId };
    }
    const segments = relative.split(/[\\/]+/);
    if (segments.includes('..') || relative.startsWith('/') || /^[A-Za-z]:/.test(relative)) {
      return {
        code: 'EVIDENCE_ESCAPES_CHECKOUT',
        message: `${at}: evidence anchor must stay inside the checkout: ${anchor}`,
        entryId
      };
    }
    const checkoutReal = realpathishCached(paths.checkoutRoot);
    const absolute = path.resolve(checkoutReal, relative);
    if (!absolute.startsWith(checkoutReal + path.sep)) {
      return {
        code: 'EVIDENCE_ESCAPES_CHECKOUT',
        message: `${at}: evidence anchor resolves outside the checkout: ${anchor}`,
        entryId
      };
    }
    if (!existsSync(absolute)) {
      return {
        code: 'EVIDENCE_DANGLING',
        message: `${at}: evidence anchor does not exist: ${anchor}`,
        entryId
      };
    }
    let realPath: string;
    try {
      realPath = realpathSync(absolute);
    } catch {
      return {
        code: 'EVIDENCE_DANGLING',
        message: `${at}: evidence anchor unreadable: ${anchor}`,
        entryId
      };
    }
    if (realPath !== absolute || !realPath.startsWith(checkoutReal + path.sep)) {
      return {
        code: 'EVIDENCE_ESCAPES_CHECKOUT',
        message: `${at}: evidence anchor must resolve to a real file inside the checkout (symlink rejected): ${anchor}`,
        entryId
      };
    }
    return null;
  }
  // plan:/doc: anchors are name references, not filesystem checks.
  if (anchor.startsWith('plan:') || anchor.startsWith('doc:')) return null;
  return {
    code: 'EVIDENCE_UNKNOWN_ANCHOR',
    message: `${at}: evidence anchor must start with repo:, test:, plan: or doc: — got ${anchor}`,
    entryId
  };
}

const realpathCache = new Map<string, string>();
function realpathishCached(input: string): string {
  const cached = realpathCache.get(input);
  if (cached !== undefined) return cached;
  // Local duplicate of fs-scan's realpathish to keep this module import-free
  // of walker internals; caching keeps repeated anchor checks cheap.
  const absolute = path.resolve(input);
  const tail: string[] = [];
  let current = absolute;
  for (;;) {
    // statSync returns undefined (not null) for a missing entry on Node >=20.
    if (statSync(current, { throwIfNoEntry: false })) {
      let real: string;
      try {
        real = realpathSync(current);
      } catch {
        real = absolute;
      }
      const resolved = tail.length === 0 ? real : path.join(real, ...tail);
      realpathCache.set(input, resolved);
      return resolved;
    }
    const parent = path.dirname(current);
    if (parent === current) {
      realpathCache.set(input, absolute);
      return absolute;
    }
    tail.unshift(path.basename(current));
    current = parent;
  }
}

/** Explains a reproducibility failure: duplicates, drift, missing rows. */
function diffLedgers(
  scope: string,
  actual: readonly { id: string; sourceDigest: string | null }[],
  expected: LedgerFile
): Violation[] {
  const violations: Violation[] = [];
  const seen = new Map<string, number>();
  actual.forEach((entry, index) => {
    const count = seen.get(entry.id);
    if (count !== undefined) {
      violations.push({
        code: 'DUPLICATE_ID',
        message: `${scope}: duplicate stable id ${entry.id} (also at index ${count})`,
        entryId: entry.id
      });
      return;
    }
    seen.set(entry.id, index);
  });

  const expectedById = new Map(expected.entries.map((entry) => [entry.id, entry]));
  const actualIds = new Set(actual.map((entry) => entry.id));

  for (const [id, expectedEntry] of expectedById) {
    const actualEntry = actual.find((candidate) => candidate.id === id);
    if (actualEntry === undefined) {
      violations.push({
        code: 'SCAN_CANDIDATE_MISSING',
        message: `${scope}: scan candidate ${id} has no ledger row — candidates must never be dropped silently`,
        entryId: id
      });
      continue;
    }
    if (actualEntry.sourceDigest !== expectedEntry.source.digest) {
      violations.push({
        code: 'SOURCE_DIGEST_MISMATCH',
        message: `${scope}: ${id} source digest ${actualEntry.sourceDigest ?? '(none)'} != current scan ${expectedEntry.source.digest}`,
        entryId: id
      });
    }
  }
  for (const id of actualIds) {
    if (!expectedById.has(id)) {
      violations.push({
        code: 'LEDGER_ROW_STALE',
        message: `${scope}: ledger row ${id} has no current scan candidate (removed from source or fabricated row)`,
        entryId: id
      });
    }
  }
  if (violations.length === 0) {
    violations.push({
      code: 'REPRODUCIBILITY',
      message: `${scope}: committed JSON differs from scan(source)+overrides without a structural diff — hand edit suspected`
    });
  }
  return violations;
}

/** Cross-file duplicate ID check (defensive against non-string ids). */
export function validateCrossFileIds(files: readonly LedgerFile[]): Violation[] {
  const violations: Violation[] = [];
  const owners = new Map<string, string>();
  for (const file of files) {
    for (const entry of file.entries) {
      if (typeof entry?.id !== 'string') continue;
      const existing = owners.get(entry.id);
      if (existing !== undefined) {
        violations.push({
          code: 'DUPLICATE_ID_CROSS_FILE',
          message: `id ${entry.id} appears in both ${existing} and ${file.scope}`,
          entryId: entry.id
        });
        continue;
      }
      owners.set(entry.id, file.scope);
    }
  }
  return violations;
}

/** Asserts the checkout root looks like the KeeCo repo. */
export function assertCheckoutRoot(root: string): void {
  // §20.4: the root AGENTS.md was removed with the retired engineering
  // docs; the checkout is now identified by its stable package structure
  // (workspace root manifest naming keeco with the apps/packages layout).
  // §20.4: AGENTS.md was removed; identify the checkout structurally — a
  // package manifest plus the apps/ and packages/ workspace directories.
  const manifestPath = path.join(root, 'package.json');
  if (!statSync(manifestPath, { throwIfNoEntry: false })?.isFile()) {
    throw new Error(`checkout root does not look like KeeCo (no package.json): ${root}`);
  }
  for (const dir of ['apps', 'packages']) {
    if (!statSync(path.join(root, dir), { throwIfNoEntry: false })?.isDirectory()) {
      throw new Error(`checkout root does not look like KeeCo (missing ${dir}/): ${root}`);
    }
  }
}

export type { LedgerEntry };
