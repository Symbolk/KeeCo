import { describe, expect, it } from 'vitest';
import {
  MatterError,
  MatterService,
  applyMatterFactEvent,
  effectiveMatterFacts,
  nextMatterFactRevision,
  propagateMatterImpact,
  validateMatterFact,
  type MatterActor,
  type MatterFact,
  type MatterRelation
} from './helpers/retired-matter/index.js';
import { InMemoryMatterStore } from './matter-fakes.js';

/**
 * P16 batch 6/7b: Matter structured facts + evidence observation. The reducer
 * matrix ports legacy domain/matter_state.go transitions; the service tests
 * port legacy service/matter_state.go + matter_evidence_observation.go over
 * the in-memory fake. The PostgreSQL repository is covered by the gated
 * integration suite in tests/api-matter.test.ts.
 */

const ACTOR: MatterActor = { tenantId: 't-1', userId: 'usr-owner' };

let sequence = 0;
const ids = (prefix: string): string => `${prefix}-${(++sequence).toString().padStart(4, '0')}`;
let tick = 0;
const now = (): Date => new Date(Date.UTC(2026, 8, 18, 0, 0, ++tick));

const T0 = new Date('2026-09-18T00:00:00Z');

function fact(overrides: Partial<MatterFact> = {}): MatterFact {
  return {
    id: 'fact-1',
    tenantId: 't-1',
    matterId: 'matter-1',
    kind: 'decision',
    key: 'release.plan',
    value: { value: '10/16' },
    summary: '发布日期 10/16',
    sourceRef: 'message-1',
    occurredAt: T0,
    recordedAt: T0,
    revision: 1,
    validity: 'candidate',
    supersedes: '',
    recordedBy: { type: 'human', id: 'usr-owner' },
    ...overrides
  };
}

function relation(overrides: Partial<MatterRelation> = {}): MatterRelation {
  return {
    id: 'rel-1',
    tenantId: 't-1',
    fromMatter: 'matter-a',
    toMatter: 'matter-b',
    kind: 'dependency',
    sourceRef: 'link-1',
    version: 1,
    createdBy: { type: 'human', id: 'usr-owner' },
    createdAt: T0,
    ...overrides
  };
}

function expectInvalid(run: () => unknown): void {
  try {
    run();
  } catch (error) {
    expect(error).toBeInstanceOf(MatterError);
    expect((error as MatterError).code).toBe('matter_invalid');
    return;
  }
  expect.unreachable('expected matter_invalid');
}

describe('matter fact reducer (legacy domain.ApplyMatterFactEvent)', () => {
  it('appends a proposal as a candidate', () => {
    const next = applyMatterFactEvent([], { type: 'proposed', fact: fact(), affectedKeys: [] });
    expect(next).toHaveLength(1);
    expect(next[0]!.validity).toBe('candidate');
  });

  it('rejects an event at or below the recorded revision for its key', () => {
    const current = [fact({ validity: 'effective' })];
    expectInvalid(() =>
      applyMatterFactEvent(current, {
        type: 'proposed',
        fact: fact({ id: 'fact-2', revision: 1 }),
        affectedKeys: []
      })
    );
    expectInvalid(() =>
      applyMatterFactEvent(current, {
        type: 'confirmed',
        fact: fact({ id: 'fact-2', revision: 0 }),
        affectedKeys: []
      })
    );
  });

  it('keeps a late earlier-occurring proposal a candidate against an effective decision', () => {
    const effective = fact({ validity: 'effective', occurredAt: new Date('2026-09-18T01:00:00Z') });
    const late = fact({
      id: 'fact-2',
      revision: 2,
      occurredAt: new Date('2026-09-18T00:30:00Z'),
      recordedAt: new Date('2026-09-18T02:00:00Z')
    });
    const next = applyMatterFactEvent([effective], {
      type: 'proposed',
      fact: late,
      affectedKeys: []
    });
    expect(next.find((item) => item.id === 'fact-2')!.validity).toBe('candidate');
    expect(next.find((item) => item.id === 'fact-1')!.validity).toBe('effective');
  });

  it('confirm retires a same-key statement awaiting verification', () => {
    const pending = fact({ validity: 'pending_verification' });
    const decision = fact({ id: 'fact-2', revision: 2 });
    const next = applyMatterFactEvent([pending], {
      type: 'confirmed',
      fact: decision,
      affectedKeys: []
    });
    expect(next.find((item) => item.id === 'fact-1')!.validity).toBe('superseded');
    expect(next.find((item) => item.id === 'fact-2')!.validity).toBe('effective');
  });

  it('confirm by identity inherits the candidate value and retires the original', () => {
    const candidate = fact({ value: { value: '10/16' } });
    const confirmation = fact({
      id: 'fact-2',
      revision: 2,
      value: undefined,
      supersedes: 'fact-1'
    });
    const next = applyMatterFactEvent([candidate], {
      type: 'confirmed',
      fact: confirmation,
      affectedKeys: []
    });
    expect(next.find((item) => item.id === 'fact-1')!.validity).toBe('superseded');
    const confirmed = next.find((item) => item.id === 'fact-2')!;
    expect(confirmed.validity).toBe('effective');
    expect(confirmed.value).toEqual({ value: '10/16' });
  });

  it('rejects a confirmation whose supersedes target is missing or mismatched', () => {
    const candidate = fact();
    expectInvalid(() =>
      applyMatterFactEvent([candidate], {
        type: 'confirmed',
        fact: fact({ id: 'fact-2', revision: 2, supersedes: 'fact-unknown' }),
        affectedKeys: []
      })
    );
    expectInvalid(() =>
      applyMatterFactEvent([candidate], {
        type: 'confirmed',
        fact: fact({ id: 'fact-2', revision: 2, kind: 'todo', supersedes: 'fact-1' }),
        affectedKeys: []
      })
    );
    expectInvalid(() =>
      applyMatterFactEvent([candidate], {
        type: 'confirmed',
        fact: fact({ id: 'fact-2', revision: 2, key: 'other.key', supersedes: 'fact-1' }),
        affectedKeys: []
      })
    );
  });

  it('evidence only marks effective facts for re-verification', () => {
    const current = [
      fact({ id: 'fact-eff', validity: 'effective' }),
      fact({ id: 'fact-cand', key: 'other.key' }),
      fact({ id: 'fact-old', validity: 'superseded' })
    ];
    const evidence = fact({
      id: 'fact-evidence',
      kind: 'text',
      key: 'evidence',
      value: undefined,
      validity: 'candidate'
    });
    const next = applyMatterFactEvent(current, {
      type: 'evidence_observed',
      fact: evidence,
      affectedKeys: ['release.plan']
    });
    expect(next.find((item) => item.id === 'fact-eff')!.validity).toBe('pending_verification');
    expect(next.find((item) => item.id === 'fact-cand')!.validity).toBe('candidate');
    expect(next.find((item) => item.id === 'fact-old')!.validity).toBe('superseded');
    // The observation itself never becomes a fact row.
    expect(next.some((item) => item.id === 'fact-evidence')).toBe(false);
  });

  it('evidence without affected keys is invalid', () => {
    expectInvalid(() =>
      applyMatterFactEvent([], {
        type: 'evidence_observed',
        fact: fact({ id: 'fact-evidence', kind: 'text', key: 'evidence', value: undefined }),
        affectedKeys: []
      })
    );
  });

  it('revoke and expire require a live supersedes target and keep audit history', () => {
    const current = [fact({ validity: 'effective' })];
    const revoked = applyMatterFactEvent(current, {
      type: 'revoked',
      fact: fact({ id: 'fact-2', revision: 2, supersedes: 'fact-1', validity: 'revoked' }),
      affectedKeys: []
    });
    expect(revoked.find((item) => item.id === 'fact-1')!.validity).toBe('revoked');
    expect(revoked.find((item) => item.id === 'fact-2')).toBeDefined();
    const expired = applyMatterFactEvent(current, {
      type: 'expired',
      fact: fact({ id: 'fact-3', revision: 2, supersedes: 'fact-1', validity: 'expired' }),
      affectedKeys: []
    });
    expect(expired.find((item) => item.id === 'fact-1')!.validity).toBe('expired');
    expectInvalid(() =>
      applyMatterFactEvent(current, {
        type: 'revoked',
        fact: fact({ id: 'fact-4', revision: 2 }),
        affectedKeys: []
      })
    );
    const superseded = [fact({ validity: 'superseded' })];
    expectInvalid(() =>
      applyMatterFactEvent(superseded, {
        type: 'revoked',
        fact: fact({ id: 'fact-5', revision: 2, supersedes: 'fact-1' }),
        affectedKeys: []
      })
    );
  });

  it('rejects malformed facts and returns a stable recordedAt+id order', () => {
    expectInvalid(() =>
      applyMatterFactEvent([], {
        type: 'proposed',
        fact: fact({ kind: 'bogus' as MatterFact['kind'] }),
        affectedKeys: []
      })
    );
    const older = fact({ id: 'fact-b', recordedAt: new Date('2026-09-18T00:00:00Z') });
    const newer = fact({
      id: 'fact-a',
      revision: 2,
      recordedAt: new Date('2026-09-18T01:00:00Z')
    });
    const next = applyMatterFactEvent([older], { type: 'proposed', fact: newer, affectedKeys: [] });
    expect(next.map((item) => item.id)).toEqual(['fact-b', 'fact-a']);
  });

  it('effectiveMatterFacts keeps effective and pending verification only', () => {
    const facts = [
      fact({ id: 'f1', validity: 'effective' }),
      fact({ id: 'f2', validity: 'pending_verification' }),
      fact({ id: 'f3', validity: 'candidate' }),
      fact({ id: 'f4', validity: 'superseded' }),
      fact({ id: 'f5', validity: 'revoked' })
    ];
    expect(effectiveMatterFacts(facts).map((item) => item.id)).toEqual(['f1', 'f2']);
  });

  it('nextMatterFactRevision follows the highest revision of the key', () => {
    const facts = [fact({ revision: 3 }), fact({ key: 'other', revision: 9 })];
    expect(nextMatterFactRevision(facts, 'release.plan')).toBe(4);
    expect(nextMatterFactRevision(facts, 'missing')).toBe(1);
  });

  it('validateMatterFact enforces identity and shape rules', () => {
    expect(validateMatterFact(fact())).toBe(true);
    expect(validateMatterFact(fact({ key: '' }))).toBe(false);
    expect(validateMatterFact(fact({ key: 'x'.repeat(129) }))).toBe(false);
    expect(validateMatterFact(fact({ summary: 'x'.repeat(513) }))).toBe(false);
    expect(validateMatterFact(fact({ value: Number.NaN }))).toBe(false);
    expect(validateMatterFact(fact({ value: { nested: [1, 'two', null, true] } }))).toBe(true);
  });
});

describe('propagateMatterImpact (legacy domain.PropagateMatterImpact)', () => {
  it('walks reverse edges breadth-first with stable ordering', () => {
    const relations = [
      relation({ id: 'rel-ab', fromMatter: 'a', toMatter: 'b' }),
      relation({ id: 'rel-bc', fromMatter: 'b', toMatter: 'c' }),
      relation({ id: 'rel-xb', fromMatter: 'x', toMatter: 'b', kind: 'reference' })
    ];
    const impacts = propagateMatterImpact(relations, 'c', ['release.plan']);
    // Multi-hop: b depends on c; a and x in turn depend on / reference b.
    expect(impacts.map((impact) => impact.matterId)).toEqual(['b', 'a', 'x']);
    expect(impacts[0]!.depth).toBe(1);
    expect(impacts[1]!.depth).toBe(2);
    expect(impacts[2]!.depth).toBe(2);
    const deeper = propagateMatterImpact(relations, 'c', ['k1', 'k2']);
    expect(deeper[0]!.reasons.map((reason) => reason.affectedKey)).toEqual(['k1', 'k2']);
    const fromB = propagateMatterImpact(relations, 'b', ['k']);
    expect(fromB.map((impact) => impact.matterId).sort()).toEqual(['a', 'x']);
    expect(fromB.every((impact) => impact.depth === 1)).toBe(true);
  });

  it('stops at cycles and honors the depth bound', () => {
    const cycle = [
      relation({ id: 'rel-1', fromMatter: 'a', toMatter: 'b' }),
      relation({ id: 'rel-2', fromMatter: 'b', toMatter: 'a' })
    ];
    const impacts = propagateMatterImpact(cycle, 'a', ['k']);
    expect(impacts.map((impact) => impact.matterId)).toEqual(['b']);
    const chain: MatterRelation[] = [];
    for (let index = 0; index < 6; index += 1) {
      chain.push(
        relation({
          id: `rel-chain-${index}`,
          fromMatter: `n${index}`,
          toMatter: `n${index + 1}`
        })
      );
    }
    const deep = propagateMatterImpact(chain, 'n6', ['k']);
    expect(deep.map((impact) => impact.matterId)).toEqual(['n5', 'n4', 'n3']);
    expect(deep.every((impact) => impact.depth <= 3)).toBe(true);
  });

  it('returns nothing for empty keys or a blank changed matter', () => {
    expect(propagateMatterImpact([relation()], '', ['k'])).toEqual([]);
    expect(propagateMatterImpact([relation()], 'matter-b', [])).toEqual([]);
    expect(propagateMatterImpact([relation()], 'matter-b', ['  '])).toEqual([]);
  });
});

describe('MatterService facts + evidence (legacy service/matter_state.go)', () => {
  async function setup(store = new InMemoryMatterStore()) {
    const service = new MatterService({ store, ids, now, workspaceId: 'wsp-1' });
    const matter = await service.create(ACTOR, {
      kind: '',
      title: '发布',
      description: '',
      businessObjectRefs: [],
      policyRefs: [],
      closurePolicyRef: '',
      state: 'active'
    });
    return { service, store, matter };
  }

  it('records a proposal as candidate and a confirmation as effective', async () => {
    const { service, matter } = await setup();
    const proposed = await service.recordMatterFact(ACTOR, {
      matterId: matter.id,
      kind: 'decision',
      key: 'release.plan',
      value: { value: '10/16' },
      summary: '发布日期 10/16',
      sourceRef: 'message-1',
      occurredAt: null,
      confirm: false,
      supersedes: ''
    });
    expect(proposed).toHaveLength(1);
    expect(proposed[0]!.validity).toBe('candidate');
    expect(proposed[0]!.revision).toBe(1);
    const confirmed = await service.recordMatterFact(ACTOR, {
      matterId: matter.id,
      kind: 'decision',
      key: 'release.plan',
      value: { value: '10/18' },
      summary: '发布日期 10/18',
      sourceRef: 'message-2',
      occurredAt: null,
      confirm: true,
      supersedes: proposed[0]!.id
    });
    const byId = new Map(confirmed.map((item) => [item.id, item]));
    expect(byId.get(proposed[0]!.id)!.validity).toBe('superseded');
    const decision = confirmed.find((item) => item.revision === 2)!;
    expect(decision.validity).toBe('effective');
    expect(decision.value).toEqual({ value: '10/18' });
  });

  it('confirmation by identity inherits the candidate value', async () => {
    const { service, matter } = await setup();
    const proposed = await service.recordMatterFact(ACTOR, {
      matterId: matter.id,
      kind: 'decision',
      key: 'release.plan',
      value: { value: '10/16' },
      summary: '发布日期 10/16',
      sourceRef: 'message-1',
      occurredAt: null,
      confirm: false,
      supersedes: ''
    });
    const confirmed = await service.recordMatterFact(ACTOR, {
      matterId: matter.id,
      kind: 'decision',
      key: 'release.plan',
      value: undefined,
      summary: '确认发布日期',
      sourceRef: 'message-2',
      occurredAt: null,
      confirm: true,
      supersedes: proposed[0]!.id
    });
    const decision = confirmed.find((item) => item.id !== proposed[0]!.id)!;
    expect(decision.value).toEqual({ value: '10/16' });
  });

  it('degrades a blank matter id to matter_unavailable (legacy quirk)', async () => {
    const { service } = await setup();
    await expect(
      service.recordMatterFact(ACTOR, {
        matterId: '   ',
        kind: 'decision',
        key: 'k',
        value: undefined,
        summary: 's',
        sourceRef: 'src',
        occurredAt: null,
        confirm: false,
        supersedes: ''
      })
    ).rejects.toMatchObject({ code: 'matter_unavailable' });
    await expect(service.matterFacts(ACTOR, '', false)).rejects.toMatchObject({
      code: 'matter_unavailable'
    });
  });

  it('lists the full history or the effective projection', async () => {
    const { service, matter } = await setup();
    await service.recordMatterFact(ACTOR, {
      matterId: matter.id,
      kind: 'todo',
      key: 'website.copy',
      value: { text: '撰稿' },
      summary: '网站文案',
      sourceRef: 'message-1',
      occurredAt: null,
      confirm: true,
      supersedes: ''
    });
    await service.recordMatterFact(ACTOR, {
      matterId: matter.id,
      kind: 'text',
      key: 'idea',
      value: undefined,
      summary: '候选想法',
      sourceRef: 'message-2',
      occurredAt: null,
      confirm: false,
      supersedes: ''
    });
    const all = await service.matterFacts(ACTOR, matter.id, false);
    expect(all).toHaveLength(2);
    const effective = await service.matterFacts(ACTOR, matter.id, true);
    expect(effective).toHaveLength(1);
    expect(effective[0]!.key).toBe('website.copy');
  });

  it('evidence marks only affected effective facts and replays idempotently', async () => {
    const { service, store, matter } = await setup();
    await service.recordMatterFact(ACTOR, {
      matterId: matter.id,
      kind: 'decision',
      key: 'release.plan',
      value: {},
      summary: '发布计划',
      sourceRef: 'message-1',
      occurredAt: null,
      confirm: true,
      supersedes: ''
    });
    await service.recordMatterFact(ACTOR, {
      matterId: matter.id,
      kind: 'decision',
      key: 'budget.cap',
      value: {},
      summary: '预算上限',
      sourceRef: 'message-2',
      occurredAt: null,
      confirm: true,
      supersedes: ''
    });
    const observed = await service.observeMatterEvidence(ACTOR, {
      eventId: 'ev-1',
      matterId: matter.id,
      sourceRef: 'https://example.com/news',
      affectedKeys: ['release.plan'],
      occurredAt: null
    });
    const byKey = new Map(observed.map((item) => [item.key, item]));
    expect(byKey.get('release.plan')!.validity).toBe('pending_verification');
    expect(byKey.get('budget.cap')!.validity).toBe('effective');
    const receipts = (store.eventsByMatter.get(matter.id) ?? []).filter(
      (event) => event.type === 'matter.evidence_received'
    );
    expect(receipts).toHaveLength(1);
    const revisionAfterFirst = store.matters.get(matter.id)!.factRevision;
    // Replay: same event, same body → no refold, no second receipt.
    const replayed = await service.observeMatterEvidence(ACTOR, {
      eventId: 'ev-1',
      matterId: matter.id,
      sourceRef: 'https://example.com/news',
      affectedKeys: ['release.plan'],
      occurredAt: null
    });
    expect(replayed.map((item) => [item.key, item.validity])).toEqual(
      observed.map((item) => [item.key, item.validity])
    );
    expect(
      (store.eventsByMatter.get(matter.id) ?? []).filter(
        (event) => event.type === 'matter.evidence_received'
      )
    ).toHaveLength(1);
    expect(store.matters.get(matter.id)!.factRevision).toBe(revisionAfterFirst);
  });

  it('rejects a conflicting replay of the same occurrence (409)', async () => {
    const { service, matter } = await setup();
    await service.observeMatterEvidence(ACTOR, {
      eventId: 'ev-2',
      matterId: matter.id,
      sourceRef: 'src-a',
      affectedKeys: ['release.plan'],
      occurredAt: null
    });
    await expect(
      service.observeMatterEvidence(ACTOR, {
        eventId: 'ev-2',
        matterId: matter.id,
        sourceRef: 'src-b',
        affectedKeys: ['release.plan'],
        occurredAt: null
      })
    ).rejects.toMatchObject({ code: 'matter_conflict' });
  });

  it('propagates evidence across visible dependency relations', async () => {
    const store = new InMemoryMatterStore();
    const { service, matter: source } = await setup(store);
    const dependent = await service.create(ACTOR, {
      kind: '',
      title: '网站',
      description: '',
      businessObjectRefs: [],
      policyRefs: [],
      closurePolicyRef: '',
      state: 'active'
    });
    await service.recordMatterFact(ACTOR, {
      matterId: dependent.id,
      kind: 'decision',
      key: 'website.copy',
      value: {},
      summary: '文案定稿',
      sourceRef: 'message-9',
      occurredAt: null,
      confirm: true,
      supersedes: ''
    });
    store.seedRelation(
      relation({
        id: 'rel-dep',
        fromMatter: dependent.id,
        toMatter: source.id,
        kind: 'dependency'
      })
    );
    await service.observeMatterEvidence(ACTOR, {
      eventId: 'ev-3',
      matterId: source.id,
      sourceRef: 'src',
      affectedKeys: ['website.copy'],
      occurredAt: null
    });
    const dependentFacts = await service.matterFacts(ACTOR, dependent.id, false);
    expect(dependentFacts.find((item) => item.key === 'website.copy')!.validity).toBe(
      'pending_verification'
    );
  });

  it('falls back to effective decisions/constraints when no key matches', async () => {
    const store = new InMemoryMatterStore();
    const { service, matter: source } = await setup(store);
    const dependent = await service.create(ACTOR, {
      kind: '',
      title: '网站',
      description: '',
      businessObjectRefs: [],
      policyRefs: [],
      closurePolicyRef: '',
      state: 'active'
    });
    await service.recordMatterFact(ACTOR, {
      matterId: dependent.id,
      kind: 'decision',
      key: 'website.copy',
      value: {},
      summary: '文案定稿',
      sourceRef: 'message-9',
      occurredAt: null,
      confirm: true,
      supersedes: ''
    });
    await service.recordMatterFact(ACTOR, {
      matterId: dependent.id,
      kind: 'text',
      key: 'note',
      value: { text: '便签' },
      summary: '便签',
      sourceRef: 'message-10',
      occurredAt: null,
      confirm: true,
      supersedes: ''
    });
    store.seedRelation(
      relation({
        id: 'rel-dep',
        fromMatter: dependent.id,
        toMatter: source.id,
        kind: 'dependency'
      })
    );
    await service.observeMatterEvidence(ACTOR, {
      eventId: 'ev-4',
      matterId: source.id,
      sourceRef: 'src',
      affectedKeys: ['unrelated.key'],
      occurredAt: null
    });
    const dependentFacts = await service.matterFacts(ACTOR, dependent.id, false);
    // The decision falls back into re-verification; the plain text fact does not.
    expect(dependentFacts.find((item) => item.key === 'website.copy')!.validity).toBe(
      'pending_verification'
    );
    expect(dependentFacts.find((item) => item.key === 'note')!.validity).toBe('effective');
  });

  it('validates the evidence request envelope (legacy limits)', async () => {
    const { service, matter } = await setup();
    const base = {
      eventId: 'ev-5',
      matterId: matter.id,
      sourceRef: 'src',
      affectedKeys: ['k'],
      occurredAt: null
    };
    await expect(
      service.observeMatterEvidence(ACTOR, { ...base, eventId: '' })
    ).rejects.toMatchObject({ code: 'matter_invalid' });
    await expect(
      service.observeMatterEvidence(ACTOR, { ...base, sourceRef: '' })
    ).rejects.toMatchObject({ code: 'matter_invalid' });
    await expect(
      service.observeMatterEvidence(ACTOR, { ...base, affectedKeys: [] })
    ).rejects.toMatchObject({ code: 'matter_invalid' });
    await expect(
      service.observeMatterEvidence(ACTOR, { ...base, affectedKeys: ['  '] })
    ).rejects.toMatchObject({ code: 'matter_invalid' });
    await expect(
      service.observeMatterEvidence(ACTOR, {
        ...base,
        eventId: `x${'y'.repeat(256)}`
      })
    ).rejects.toMatchObject({ code: 'matter_invalid' });
  });

  it('hides facts from non-members', async () => {
    const { service, matter } = await setup();
    await expect(
      service.matterFacts({ tenantId: 't-1', userId: 'usr-stranger' }, matter.id, false)
    ).rejects.toMatchObject({ code: 'resource_not_found' });
  });
});
