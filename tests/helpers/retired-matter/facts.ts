/**
 * P16 batch 6/7b: Matter structured state — the fact reducer ported from the
 * legacy Go `orchestration/domain/matter_state.go`, plus the relation/impact
 * domain from `matter_relation.go` that evidence observation propagates
 * through. Relation writes arrive with batch 6/7c; this file carries the
 * read-side graph the evidence fold needs.
 *
 * The reducer is the only authority on validity transitions: candidates never
 * override effective decisions, evidence only marks records for
 * re-verification, and explicit revoke/expire are the only paths to invalid.
 */
import {
  businessPrincipalValid,
  matterInvalid,
  validIdentity,
  type BusinessPrincipal,
  type MatterError
} from './types.js';

export type MatterFactKind = 'date' | 'text' | 'number' | 'decision' | 'constraint' | 'todo';

export function matterFactKindValid(kind: MatterFactKind): boolean {
  return ['date', 'text', 'number', 'decision', 'constraint', 'todo'].includes(kind);
}

export type MatterFactValidity =
  'candidate' | 'effective' | 'pending_verification' | 'superseded' | 'revoked' | 'expired';

export function matterFactValidityValid(validity: MatterFactValidity): boolean {
  return [
    'candidate',
    'effective',
    'pending_verification',
    'superseded',
    'revoked',
    'expired'
  ].includes(validity);
}

/**
 * Legacy domain.MatterFact. `value` is the structured payload as parsed JSON;
 * `undefined` mirrors the legacy empty json.RawMessage.
 */
export interface MatterFact {
  id: string;
  tenantId: string;
  matterId: string;
  kind: MatterFactKind;
  key: string;
  value: unknown;
  summary: string;
  sourceRef: string;
  occurredAt: Date;
  recordedAt: Date;
  revision: number;
  validity: MatterFactValidity;
  supersedes: string;
  recordedBy: BusinessPrincipal;
}

/** Legacy json.Valid on the raw message: any JSON value except undefined. */
function factValueValid(value: unknown): boolean {
  if (value === undefined) return true;
  if (value === null) return true;
  const type = typeof value;
  if (type === 'boolean' || type === 'string') return true;
  if (type === 'number') return Number.isFinite(value as number);
  if (Array.isArray(value)) return value.every(factValueValid);
  if (type === 'object')
    return Object.values(value as Record<string, unknown>).every(factValueValid);
  return false;
}

function validFactTimestamp(value: Date): boolean {
  return !Number.isNaN(value.getTime());
}

/** Legacy domain.ValidateMatterFact. */
export function validateMatterFact(fact: MatterFact): boolean {
  return (
    validIdentity(fact.id) &&
    validIdentity(fact.tenantId) &&
    validIdentity(fact.matterId) &&
    matterFactKindValid(fact.kind) &&
    validIdentity(fact.key) &&
    validIdentity(fact.sourceRef) &&
    businessPrincipalValid(fact.recordedBy) &&
    validFactTimestamp(fact.occurredAt) &&
    validFactTimestamp(fact.recordedAt) &&
    fact.revision >= 0 &&
    matterFactValidityValid(fact.validity) &&
    fact.key.length <= 128 &&
    fact.summary.length <= 512 &&
    factValueValid(fact.value)
  );
}

/** Legacy domain.MatterFactEventType. */
export type MatterFactEventType =
  'proposed' | 'confirmed' | 'evidence_observed' | 'revoked' | 'expired';

/**
 * Legacy domain.MatterFactEvent. Causal ordering is carried by fact.revision
 * (monotonic per matter+key); a late event at or below the recorded revision
 * for its key is rejected instead of overwriting newer truth.
 */
export interface MatterFactEventFold {
  type: MatterFactEventType;
  fact: MatterFact;
  /** Limits evidence events to the concrete facts they touch. */
  affectedKeys: string[];
}

function factsForKey(facts: MatterFact[], key: string): MatterFact[] {
  return facts.filter((fact) => fact.key === key);
}

function latestFact(facts: MatterFact[]): MatterFact | null {
  let latest: MatterFact | null = null;
  for (const fact of facts) {
    if (latest === null || fact.revision > latest.revision) latest = fact;
  }
  return latest;
}

function factInvalid(): MatterError {
  // Legacy ErrMatterFactInvalid maps onto the same 400 envelope as other
  // invalid Matter commands.
  return matterInvalid();
}

/**
 * Legacy domain.ApplyMatterFactEvent: fold one event into the current fact
 * set. It never invents confirmations — a proposal stays a candidate until an
 * authorized confirm.
 */
export function applyMatterFactEvent(
  current: MatterFact[],
  event: MatterFactEventFold
): MatterFact[] {
  if (!validateMatterFact(event.fact)) throw factInvalid();
  const fact: MatterFact = { ...event.fact };
  const next = current.map((item) => ({ ...item }));
  const latest = latestFact(factsForKey(next, fact.key));

  switch (event.type) {
    case 'proposed': {
      if (latest !== null && fact.revision <= latest.revision) throw factInvalid();
      if (
        latest !== null &&
        latest.validity === 'effective' &&
        fact.occurredAt.getTime() <= latest.occurredAt.getTime()
      ) {
        // A later-recorded but earlier-occurring proposal must not outrank an
        // effective decision; keep it as a candidate with history.
        fact.validity = 'candidate';
      } else if (fact.validity !== 'candidate') {
        fact.validity = 'candidate';
      }
      next.push(fact);
      break;
    }
    case 'confirmed': {
      if (latest !== null && fact.revision <= latest.revision) throw factInvalid();
      if (fact.supersedes !== '') {
        const index = next.findIndex((original) => original.id === fact.supersedes);
        const original = index >= 0 ? next[index]! : null;
        if (original === null) throw factInvalid();
        if (
          original.tenantId !== fact.tenantId ||
          original.matterId !== fact.matterId ||
          original.key !== fact.key ||
          original.kind !== fact.kind ||
          (original.validity !== 'candidate' &&
            original.validity !== 'effective' &&
            original.validity !== 'pending_verification')
        ) {
          throw factInvalid();
        }
        // Confirming a proposal by identity preserves its structured value
        // when an older client only sends the source and summary.
        if (original.validity === 'candidate' && fact.value === undefined) {
          fact.value = original.value;
        }
        next[index] = { ...original, validity: 'superseded' };
      }
      fact.validity = 'effective';
      next.push(fact);
      // Reconfirmation also retires a previous statement awaiting verification;
      // otherwise both old and new decisions would remain current truth.
      for (let index = 0; index < next.length; index += 1) {
        const item = next[index]!;
        if (
          item.key === fact.key &&
          item.id !== fact.id &&
          (item.validity === 'effective' || item.validity === 'pending_verification')
        ) {
          next[index] = { ...item, validity: 'superseded' };
        }
      }
      break;
    }
    case 'evidence_observed': {
      if (event.affectedKeys.length === 0) throw factInvalid();
      for (let index = 0; index < next.length; index += 1) {
        const item = next[index]!;
        if (event.affectedKeys.includes(item.key) && item.validity === 'effective') {
          next[index] = { ...item, validity: 'pending_verification' };
        }
      }
      break;
    }
    case 'revoked':
    case 'expired': {
      if (fact.supersedes === '') throw factInvalid();
      const invalid = event.type === 'expired' ? 'expired' : 'revoked';
      let touched = false;
      for (let index = 0; index < next.length; index += 1) {
        const item = next[index]!;
        if (item.id === fact.supersedes && item.validity !== 'superseded') {
          next[index] = { ...item, validity: invalid };
          touched = true;
        }
      }
      if (!touched) throw factInvalid();
      // The revocation record itself stays as sourced audit history.
      next.push(fact);
      break;
    }
    default:
      throw factInvalid();
  }
  next.sort((left, right) => {
    const byRecorded = left.recordedAt.getTime() - right.recordedAt.getTime();
    return byRecorded !== 0 ? byRecorded : left.id < right.id ? -1 : left.id > right.id ? 1 : 0;
  });
  return next;
}

/**
 * Legacy domain.EffectiveMatterFacts: the matter's current truth — effective
 * facts plus facts pending re-verification. (The legacy "newest first per key"
 * doc comment describes reader ordering; the fold order is retained here, as
 * in the Go implementation.)
 */
export function effectiveMatterFacts(facts: MatterFact[]): MatterFact[] {
  return facts.filter(
    (fact) => fact.validity === 'effective' || fact.validity === 'pending_verification'
  );
}

// ---------------------------------------------------------------------------
// Relations + impact propagation (legacy domain/matter_relation.go). Writes
// arrive with batch 6/7c; evidence observation reads the graph now.
// ---------------------------------------------------------------------------

export type MatterRelationKind = 'dependency' | 'reference' | 'blocker';

export function matterRelationKindValid(kind: MatterRelationKind): boolean {
  return ['dependency', 'reference', 'blocker'].includes(kind);
}

/** Legacy domain.MatterRelation: a typed, sourced, versioned directed edge. */
export interface MatterRelation {
  id: string;
  tenantId: string;
  fromMatter: string;
  toMatter: string;
  kind: MatterRelationKind;
  sourceRef: string;
  version: number;
  createdBy: BusinessPrincipal;
  createdAt: Date;
}

/** Legacy domain.ValidateMatterRelation. */
export function validateMatterRelation(relation: MatterRelation): boolean {
  return (
    validIdentity(relation.id) &&
    validIdentity(relation.tenantId) &&
    validIdentity(relation.fromMatter) &&
    validIdentity(relation.toMatter) &&
    relation.fromMatter !== relation.toMatter &&
    matterRelationKindValid(relation.kind) &&
    validIdentity(relation.sourceRef) &&
    relation.version >= 1 &&
    businessPrincipalValid(relation.createdBy) &&
    validFactTimestamp(relation.createdAt)
  );
}

/** Legacy domain.MatterImpactReason. */
export interface MatterImpactReason {
  relationId: string;
  kind: MatterRelationKind;
  fromMatter: string;
  toMatter: string;
  affectedKey: string;
}

/** Legacy domain.MatterImpact: one node reached by bounded propagation. */
export interface MatterImpact {
  matterId: string;
  depth: number;
  reasons: MatterImpactReason[];
}

/**
 * Fixed code policies, not operator config: a changed matter reaches at most
 * its dependents within three hops and at most sixty-four impacted nodes.
 */
export const MATTER_IMPACT_MAX_DEPTH = 3;
export const MATTER_IMPACT_MAX_NODES = 64;

/**
 * Legacy domain.PropagateMatterImpact: walk the reverse edges (who depends on
 * / references / is blocked by the changed matter) breadth-first, dedupe by
 * node, stop at cycles, honor the fixed depth and node limits.
 */
export function propagateMatterImpact(
  relations: MatterRelation[],
  changedMatterId: string,
  affectedKeys: string[]
): MatterImpact[] {
  if (changedMatterId === '' || affectedKeys.length === 0) return [];
  const keys = [
    ...new Set(affectedKeys.map((key) => key.trim()).filter((key) => key !== ''))
  ].sort();
  if (keys.length === 0) return [];
  // Keep the shortest path and bounded result stable across source ordering.
  const sorted = [...relations].sort((left, right) => (left.id < right.id ? -1 : 1));
  // Index edges by their target: a change at To propagates to From.
  const byTarget = new Map<string, MatterRelation[]>();
  for (const relation of sorted) {
    const edges = byTarget.get(relation.toMatter) ?? [];
    edges.push(relation);
    byTarget.set(relation.toMatter, edges);
  }
  const impacts: MatterImpact[] = [];
  const seen = new Set<string>([changedMatterId]);
  interface Frontier {
    matterId: string;
    depth: number;
    reasons: MatterImpactReason[];
  }
  const queue: Frontier[] = [{ matterId: changedMatterId, depth: 0, reasons: [] }];
  while (queue.length > 0) {
    const current = queue.shift()!;
    if (current.depth >= MATTER_IMPACT_MAX_DEPTH) continue;
    for (const relation of byTarget.get(current.matterId) ?? []) {
      if (seen.has(relation.fromMatter)) continue;
      seen.add(relation.fromMatter);
      const reasons = [
        ...current.reasons,
        ...keys.map((key) => ({
          relationId: relation.id,
          kind: relation.kind,
          fromMatter: relation.fromMatter,
          toMatter: relation.toMatter,
          affectedKey: key
        }))
      ];
      impacts.push({ matterId: relation.fromMatter, depth: current.depth + 1, reasons });
      if (impacts.length >= MATTER_IMPACT_MAX_NODES) return impacts;
      queue.push({ matterId: relation.fromMatter, depth: current.depth + 1, reasons });
    }
  }
  return impacts;
}

// ---------------------------------------------------------------------------
// Service-layer types (legacy service/matter_state.go +
// matter_evidence_observation.go)
// ---------------------------------------------------------------------------

/**
 * Legacy service.MatterFactApplication: the store-side result of one applied
 * transition — the folded fact set plus the audit coordinates to persist with
 * it.
 */
export interface MatterFactApplication {
  facts: MatterFact[];
  factId: string;
  eventType: MatterFactEventType;
  /**
   * Observation provenance belongs to the durable event, not to the older
   * statement whose validity changes. Its original content/source stay intact.
   */
  sourceRef: string;
  occurredAt: Date;
  recordedAt: Date;
  affectedKeys: string[];
  evidenceEventId: string;
  sourceMatterId: string;
}

/**
 * Legacy service.MatterEvidenceObservation: one accepted source occurrence.
 * The request digest excludes server-assigned time, so an omitted occurrence
 * time remains retryable after restart or later reconfirmation.
 */
export interface MatterEvidenceObservation {
  eventId: string;
  journalId: string;
  requestDigest: string;
  sourceRef: string;
  affectedKeys: string[];
  occurredAt: Date;
  recordedAt: Date;
}

/** Legacy service.RecordMatterFactRequest (actor carried separately). */
export interface RecordMatterFactCommand {
  matterId: string;
  kind: MatterFactKind;
  key: string;
  value: unknown;
  summary: string;
  sourceRef: string;
  occurredAt: Date | null;
  /** Confirm marks an authorized decision instead of a proposal. */
  confirm: boolean;
  supersedes: string;
}

/** Legacy service.ObserveMatterEvidenceRequest (actor carried separately). */
export interface ObserveMatterEvidenceCommand {
  eventId: string;
  matterId: string;
  sourceRef: string;
  affectedKeys: string[];
  occurredAt: Date | null;
}

/** Legacy service.nextMatterFactRevision. */
export function nextMatterFactRevision(facts: MatterFact[], key: string): number {
  let highest = 0;
  for (const fact of facts) {
    if (fact.key === key && fact.revision > highest) highest = fact.revision;
  }
  return highest + 1;
}
