import { describe, expect, it } from 'vitest';
import {
  MatterError,
  MatterService,
  currentMatterStage,
  defaultMatterWorkspaceFields,
  matterPurposeReadiness,
  matterStateTransitionAllowed,
  matterWorkspaceFieldsValid,
  normalizedMatterRefs,
  validIdentity,
  validateMatter,
  type Matter,
  type MatterActor,
  type MatterWorkspaceFields
} from './helpers/retired-matter/index.js';
import { InMemoryMatterStore } from './matter-fakes.js';

/**
 * P16 batch 6/7a: Matter domain invariants and service behavior over the
 * in-memory fake (tests/matter-fakes.ts). The PostgreSQL repository is
 * covered by the gated integration suite in tests/api-matter.test.ts.
 * Legacy source: orchestration/domain/matter*.go + service/matter*.go.
 */

const ACTOR: MatterActor = { tenantId: 't-1', userId: 'usr-owner' };
const OTHER: MatterActor = { tenantId: 't-1', userId: 'usr-peer' };

let sequence = 0;
const ids = (prefix: string): string => `${prefix}-${(++sequence).toString().padStart(4, '0')}`;
let tick = 0;
const now = (): Date => new Date(Date.UTC(2026, 8, 18, 0, 0, ++tick));

function makeService(store = new InMemoryMatterStore()): MatterService {
  return new MatterService({ store, ids, now, workspaceId: 'wsp-1' });
}

function validMatter(overrides: Partial<Matter> = {}): Matter {
  const at = new Date('2026-09-18T00:00:00Z');
  return {
    id: 'matter-1',
    tenantId: 't-1',
    kind: 'general',
    title: '季度复盘',
    description: '',
    factRevision: 1,
    accountableOwner: { type: 'human', id: 'usr-owner' },
    businessObjectRefs: [],
    policyRefs: [],
    closurePolicyRef: 'closure:manual-review',
    state: 'active',
    createdAt: at,
    updatedAt: at,
    rowVersion: 1,
    ...overrides
  };
}

async function createMatter(
  service: MatterService,
  title = '季度复盘',
  state: 'draft' | 'active' | '' = 'active'
): Promise<Matter> {
  return service.create(ACTOR, {
    kind: '',
    title,
    description: '',
    businessObjectRefs: [],
    policyRefs: [],
    closurePolicyRef: '',
    state
  });
}

describe('matter domain invariants', () => {
  it('validIdentity matches the legacy pattern', () => {
    expect(validIdentity('matter-1')).toBe(true);
    expect(validIdentity('a.b:c+d_e')).toBe(true);
    expect(validIdentity('')).toBe(false);
    expect(validIdentity(' leading')).toBe(false);
    expect(validIdentity('trailing ')).toBe(false);
    expect(validIdentity('-leading-dash')).toBe(false);
    expect(validIdentity('has space')).toBe(false);
    expect(validIdentity('x'.repeat(257))).toBe(false);
  });

  it('validateMatter enforces the legacy aggregate rules', () => {
    expect(validateMatter(validMatter())).toBe(true);
    expect(validateMatter(validMatter({ title: '' }))).toBe(false);
    expect(validateMatter(validMatter({ title: '  padded' }))).toBe(false);
    expect(validateMatter(validMatter({ factRevision: 0 }))).toBe(false);
    expect(validateMatter(validMatter({ rowVersion: 0 }))).toBe(false);
    // The accountable owner must be a human principal.
    expect(validateMatter(validMatter({ accountableOwner: { type: 'agent', id: 'agt-1' } }))).toBe(
      false
    );
    // Reference lists reject case-insensitive duplicates.
    expect(validateMatter(validMatter({ businessObjectRefs: ['Ref-A', 'ref-a'] }))).toBe(false);
    expect(validateMatter(validMatter({ updatedAt: new Date('2026-09-17T00:00:00Z') }))).toBe(
      false
    );
  });

  it('matterStateTransitionAllowed protects terminal states and the completion gate', () => {
    expect(matterStateTransitionAllowed('draft', 'active')).toBe(true);
    expect(matterStateTransitionAllowed('draft', 'cancelled')).toBe(true);
    expect(matterStateTransitionAllowed('draft', 'blocked')).toBe(false);
    expect(matterStateTransitionAllowed('active', 'blocked')).toBe(true);
    expect(matterStateTransitionAllowed('blocked', 'active')).toBe(true);
    // Completion stays behind the business completion gate.
    expect(matterStateTransitionAllowed('active', 'completed')).toBe(false);
    expect(matterStateTransitionAllowed('draft', 'completed')).toBe(false);
    // Terminal states never transition, not even onto themselves.
    expect(matterStateTransitionAllowed('completed', 'active')).toBe(false);
    expect(matterStateTransitionAllowed('completed', 'completed')).toBe(false);
    expect(matterStateTransitionAllowed('cancelled', 'cancelled')).toBe(false);
    expect(matterStateTransitionAllowed('active', 'active')).toBe(true);
  });

  it('matterWorkspaceFieldsValid enforces the ladder invariants', () => {
    const base = defaultMatterWorkspaceFields();
    expect(matterWorkspaceFieldsValid(base)).toBe(true);
    const ladder: MatterWorkspaceFields = {
      ...base,
      stages: [
        { key: 's1', label: '收集', state: 'completed' },
        { key: 's2', label: '评审', state: 'active' }
      ],
      stageKey: 's2'
    };
    expect(matterWorkspaceFieldsValid(ladder)).toBe(true);
    // Once a stage is completed no later stage may stay pending: the legacy
    // projection rejects a ladder that would read backwards.
    expect(
      matterWorkspaceFieldsValid({
        ...ladder,
        stages: [
          { key: 's1', label: '收集', state: 'completed' },
          { key: 's2', label: '评审', state: 'pending' }
        ],
        stageKey: ''
      })
    ).toBe(false);
    // At most one active stage.
    expect(
      matterWorkspaceFieldsValid({
        ...ladder,
        stages: [
          { key: 's1', label: 'a', state: 'active' },
          { key: 's2', label: 'b', state: 'active' }
        ]
      })
    ).toBe(false);
    // The pinned key must exist on the ladder.
    expect(matterWorkspaceFieldsValid({ ...ladder, stageKey: 'missing' })).toBe(false);
    // Tags dedupe case-insensitively.
    expect(matterWorkspaceFieldsValid({ ...base, tags: ['VIP', 'vip'] })).toBe(false);
    expect(
      matterWorkspaceFieldsValid({
        ...base,
        priority: 'bogus' as MatterWorkspaceFields['priority']
      })
    ).toBe(false);
  });

  it('currentMatterStage prefers the pinned key, then active, then the completed prefix', () => {
    const fields: MatterWorkspaceFields = {
      ...defaultMatterWorkspaceFields(),
      stages: [
        { key: 's1', label: 'a', state: 'completed' },
        { key: 's2', label: 'b', state: 'active' },
        { key: 's3', label: 'c', state: 'pending' }
      ],
      stageKey: 's3'
    };
    expect(currentMatterStage(fields)?.key).toBe('s3');
    expect(currentMatterStage({ ...fields, stageKey: '' })?.key).toBe('s2');
    expect(
      currentMatterStage({
        ...fields,
        stageKey: '',
        stages: [
          { key: 's1', label: 'a', state: 'completed' },
          { key: 's2', label: 'b', state: 'completed' },
          { key: 's3', label: 'c', state: 'pending' }
        ]
      })?.key
    ).toBe('s2');
    expect(currentMatterStage(defaultMatterWorkspaceFields())).toBeNull();
  });

  it('normalizedMatterRefs trims, dedupes case-insensitively and caps at 64', () => {
    expect(normalizedMatterRefs([' a ', 'B'])).toEqual(['a', 'B']);
    expect(() => normalizedMatterRefs(['A', 'a'])).toThrow(MatterError);
    expect(() => normalizedMatterRefs([''])).toThrow(MatterError);
    expect(() => normalizedMatterRefs(Array.from({ length: 65 }, (_, i) => `r${i}`))).toThrow(
      MatterError
    );
  });

  it('matterPurposeReadiness maps state + goal bindings', () => {
    const matter = validMatter();
    expect(matterPurposeReadiness(matter, 0)).toBe('needs_goal');
    expect(matterPurposeReadiness(matter, 1)).toBe('ready');
    expect(matterPurposeReadiness(validMatter({ state: 'draft' }), 0)).toBe('exploratory');
    expect(matterPurposeReadiness(validMatter({ state: 'completed' }), 5)).toBe('not_applicable');
    expect(matterPurposeReadiness(validMatter({ state: 'cancelled' }), 0)).toBe('not_applicable');
  });
});

describe('MatterService core CRUD', () => {
  it('create applies the legacy defaults and writes the owner member + created event', async () => {
    const store = new InMemoryMatterStore();
    const service = makeService(store);
    const matter = await createMatter(service);
    expect(matter.kind).toBe('general');
    expect(matter.closurePolicyRef).toBe('closure:manual-review');
    expect(matter.state).toBe('active');
    expect(matter.factRevision).toBe(1);
    expect(matter.rowVersion).toBe(1);
    expect(matter.accountableOwner).toEqual({ type: 'human', id: ACTOR.userId });
    const members = await service.members(ACTOR, matter.id);
    expect(members).toHaveLength(1);
    expect(members[0]).toMatchObject({ role: 'owner', status: 'active' });
    const events = await service.events(ACTOR, matter.id, 0, 100);
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({ type: 'matter.created', sequence: 1 });
  });

  it('create rejects blank titles and non-initial states', async () => {
    const service = makeService();
    await expect(createMatter(service, '   ')).rejects.toMatchObject({ code: 'matter_invalid' });
    await expect(
      service.create(ACTOR, {
        kind: '',
        title: 'x',
        description: '',
        businessObjectRefs: [],
        policyRefs: [],
        closurePolicyRef: '',
        state: 'blocked' as 'active'
      })
    ).rejects.toMatchObject({ code: 'matter_invalid' });
  });

  it('update bumps factRevision only when facts change and enforces the state machine', async () => {
    const service = makeService();
    const matter = await createMatter(service, '初始', 'draft');
    // No-op update returns the current row untouched.
    const noop = await service.update(ACTOR, {
      matterId: matter.id,
      expectedRowVersion: matter.rowVersion
    });
    expect(noop.rowVersion).toBe(1);
    const moved = await service.update(ACTOR, {
      matterId: matter.id,
      expectedRowVersion: matter.rowVersion,
      state: 'active'
    });
    expect(moved.state).toBe('active');
    expect(moved.factRevision).toBe(1);
    expect(moved.rowVersion).toBe(2);
    const renamed = await service.update(ACTOR, {
      matterId: matter.id,
      expectedRowVersion: moved.rowVersion,
      title: '改名'
    });
    expect(renamed.factRevision).toBe(2);
    // draft → blocked is not an allowed transition.
    const draft = await createMatter(service, '草稿', 'draft');
    await expect(
      service.update(ACTOR, {
        matterId: draft.id,
        expectedRowVersion: draft.rowVersion,
        state: 'blocked'
      })
    ).rejects.toMatchObject({ code: 'matter_invalid' });
  });

  it('update treats expectedRowVersion as advisory, like the legacy service', async () => {
    // Legacy MatterService.Update ignores request.ExpectedRowVersion and passes
    // the freshly read row version into UpdateOwned; the serialized repository
    // transaction is the actual CAS. A stale client version still succeeds.
    const service = makeService();
    const matter = await createMatter(service);
    await service.update(ACTOR, {
      matterId: matter.id,
      expectedRowVersion: 1,
      title: '新'
    });
    const again = await service.update(ACTOR, {
      matterId: matter.id,
      expectedRowVersion: 1,
      title: '又新'
    });
    expect(again.rowVersion).toBe(3);
    expect(again.title).toBe('又新');
  });

  it('member management rejects self-adds, owner role and duplicates', async () => {
    const service = makeService();
    const matter = await createMatter(service);
    await expect(
      service.addMember(ACTOR, { matterId: matter.id, principalId: ACTOR.userId, role: 'reviewer' })
    ).rejects.toMatchObject({ code: 'matter_invalid' });
    await expect(
      service.addMember(ACTOR, { matterId: matter.id, principalId: OTHER.userId, role: 'owner' })
    ).rejects.toMatchObject({ code: 'matter_invalid' });
    const added = await service.addMember(ACTOR, {
      matterId: matter.id,
      principalId: OTHER.userId,
      role: 'contributor'
    });
    expect(added.status).toBe('active');
    await expect(
      service.addMember(ACTOR, { matterId: matter.id, principalId: OTHER.userId, role: 'reviewer' })
    ).rejects.toMatchObject({ code: 'matter_conflict' });
    // The new member can read the matter; a stranger cannot.
    await expect(service.get(OTHER, matter.id)).resolves.toMatchObject({ id: matter.id });
    await expect(
      service.get({ tenantId: 't-1', userId: 'usr-stranger' }, matter.id)
    ).rejects.toMatchObject({ code: 'resource_not_found' });
    const removed = await service.removeMember(ACTOR, {
      matterId: matter.id,
      principalId: OTHER.userId
    });
    expect(removed.status).toBe('removed');
    await expect(service.get(OTHER, matter.id)).rejects.toMatchObject({
      code: 'resource_not_found'
    });
  });

  it('memory updates are CAS-guarded and role-guarded', async () => {
    const service = makeService();
    const matter = await createMatter(service);
    const view = await service.memory(ACTOR, matter.id);
    expect(view).toMatchObject({ canEdit: true, memory: { revision: 0, text: '' } });
    const saved = await service.updateMemory(ACTOR, {
      matterId: matter.id,
      text: '关键上下文',
      expectedRevision: 0
    });
    expect(saved.memory.revision).toBe(1);
    await expect(
      service.updateMemory(ACTOR, { matterId: matter.id, text: '并发写', expectedRevision: 0 })
    ).rejects.toMatchObject({ code: 'matter_conflict' });
    // An observer may read but not edit.
    await service.addMember(ACTOR, {
      matterId: matter.id,
      principalId: OTHER.userId,
      role: 'observer'
    });
    const peerView = await service.memory(OTHER, matter.id);
    expect(peerView.canEdit).toBe(false);
    await expect(
      service.updateMemory(OTHER, { matterId: matter.id, text: 'x', expectedRevision: 1 })
    ).rejects.toMatchObject({ code: 'matter_memory_edit_forbidden' });
  });

  it('complete passes through the owner gate and locks the matter afterwards', async () => {
    const service = makeService();
    const matter = await createMatter(service);
    await service.addMember(ACTOR, {
      matterId: matter.id,
      principalId: OTHER.userId,
      role: 'contributor'
    });
    // Only the owner may complete.
    await expect(
      service.complete(OTHER, {
        matterId: matter.id,
        expectedRowVersion: 1,
        summary: 'done',
        evidenceRefs: []
      })
    ).rejects.toMatchObject({ code: 'resource_not_found' });
    const done = await service.complete(ACTOR, {
      matterId: matter.id,
      expectedRowVersion: 1,
      summary: '验收通过',
      evidenceRefs: ['evidence:1']
    });
    expect(done.state).toBe('completed');
    // Completing a second time trips the completion gate (the matter no
    // longer satisfies the completable predicate).
    await expect(
      service.complete(ACTOR, {
        matterId: matter.id,
        expectedRowVersion: done.rowVersion,
        summary: '再次',
        evidenceRefs: []
      })
    ).rejects.toMatchObject({ code: 'matter_completion_blocked' });
    await expect(
      service.update(ACTOR, {
        matterId: matter.id,
        expectedRowVersion: done.rowVersion,
        title: 'x'
      })
    ).rejects.toMatchObject({ code: 'matter_conflict' });
  });
});

describe('MatterService query cursor', () => {
  async function seed(service: MatterService, count: number): Promise<Matter[]> {
    const items: Matter[] = [];
    for (let index = 0; index < count; index += 1) {
      items.push(await createMatter(service, `事项 ${index}`));
    }
    return items;
  }

  it('pages with an opaque cursor scoped to the query', async () => {
    const service = makeService();
    await seed(service, 5);
    const first = await service.query(ACTOR, {
      limit: 2,
      relationship: '',
      state: '',
      keyword: '',
      cursor: ''
    });
    expect(first.items).toHaveLength(2);
    expect(first.nextCursor).not.toBe('');
    const second = await service.query(ACTOR, {
      limit: 2,
      relationship: '',
      state: '',
      keyword: '',
      cursor: first.nextCursor
    });
    expect(second.items).toHaveLength(2);
    const third = await service.query(ACTOR, {
      limit: 2,
      relationship: '',
      state: '',
      keyword: '',
      cursor: second.nextCursor
    });
    expect(third.items).toHaveLength(1);
    expect(third.nextCursor).toBe('');
    const seen = new Set(
      [...first.items, ...second.items, ...third.items].map((item) => item.matter.id)
    );
    expect(seen.size).toBe(5);
    // A cursor minted under one keyword is rejected under another.
    await expect(
      service.query(ACTOR, {
        limit: 2,
        relationship: '',
        state: '',
        keyword: '别的',
        cursor: first.nextCursor
      })
    ).rejects.toMatchObject({ code: 'matter_invalid' });
    await expect(
      service.query(ACTOR, {
        limit: 2,
        relationship: '',
        state: '',
        keyword: '',
        cursor: 'not-a-cursor!!!'
      })
    ).rejects.toMatchObject({ code: 'matter_invalid' });
  });

  it('filters by relationship, state and keyword like the legacy board', async () => {
    const service = makeService();
    const owned = await createMatter(service, '自有 _alpha_');
    const other = await createMatter(service, '待协作');
    await service.addMember(ACTOR, {
      matterId: other.id,
      principalId: OTHER.userId,
      role: 'contributor'
    });
    const participating = await service.query(OTHER, {
      limit: 50,
      relationship: 'participating',
      state: '',
      keyword: '',
      cursor: ''
    });
    expect(participating.items.map((item) => item.matter.id)).toEqual([other.id]);
    const ownedPage = await service.query(ACTOR, {
      limit: 50,
      relationship: 'owned',
      state: '',
      keyword: '',
      cursor: ''
    });
    expect(ownedPage.items.map((item) => item.matter.id)).toContain(owned.id);
    const keyword = await service.query(ACTOR, {
      limit: 50,
      relationship: '',
      state: '',
      keyword: '_ALPHA_',
      cursor: ''
    });
    expect(keyword.items.map((item) => item.matter.id)).toEqual([owned.id]);
    await expect(
      service.query(ACTOR, { limit: 101, relationship: '', state: '', keyword: '', cursor: '' })
    ).rejects.toMatchObject({ code: 'matter_invalid' });
    await expect(
      service.query(ACTOR, {
        limit: 10,
        relationship: 'bogus',
        state: '',
        keyword: '',
        cursor: ''
      })
    ).rejects.toMatchObject({ code: 'matter_invalid' });
  });
});

describe('MatterService workspace + stats', () => {
  it('merges workspace patches, enforces validity and CAS, and no-ops cleanly', async () => {
    const service = makeService();
    const matter = await createMatter(service);
    const patched = await service.updateWorkspace(ACTOR, {
      matterId: matter.id,
      expectedRowVersion: 1,
      priority: 'high',
      tags: ['VIP', ' 法务 '],
      stages: [
        { key: 's1', label: '收集', state: 'active' },
        { key: 's2', label: '评审', state: 'pending' }
      ],
      stageKey: 's1'
    });
    expect(patched.rowVersion).toBe(2);
    expect(patched.fields).toMatchObject({
      priority: 'high',
      tags: ['VIP', '法务'],
      stageKey: 's1'
    });
    // Re-sending the same patch is a no-op and keeps the row version.
    const again = await service.updateWorkspace(ACTOR, {
      matterId: matter.id,
      expectedRowVersion: 2,
      priority: 'high',
      tags: ['VIP', '法务'],
      stages: [
        { key: 's1', label: '收集', state: 'active' },
        { key: 's2', label: '评审', state: 'pending' }
      ],
      stageKey: 's1'
    });
    expect(again.rowVersion).toBe(2);
    await expect(
      service.updateWorkspace(ACTOR, {
        matterId: matter.id,
        expectedRowVersion: 1,
        priority: 'low'
      })
    ).rejects.toMatchObject({ code: 'matter_conflict' });
    // Clearing the ladder also clears the pinned key.
    const cleared = await service.updateWorkspace(ACTOR, {
      matterId: matter.id,
      expectedRowVersion: 2,
      stages: []
    });
    expect(cleared.fields.stageKey).toBe('');
    const stats = await service.stats(ACTOR);
    expect(stats).toEqual({ needsAction: 0, inProgress: 1, waiting: 0, completedRecent: 0 });
  });
});

describe('MatterService capture', () => {
  function command(overrides: Record<string, unknown> = {}) {
    return {
      requestKey: 'req-1',
      collaborationId: 'colb-1',
      sourceRunId: '',
      sourceMatter: null,
      title: '捕获事项',
      description: '',
      memory: '记忆',
      goal: null,
      ...overrides
    };
  }

  it('captures once per request key and replays the stored body', async () => {
    const store = new InMemoryMatterStore();
    store.joinCollaboration('colb-1', ACTOR.userId);
    const service = makeService(store);
    const first = await service.capture(ACTOR, command());
    expect(first.goalOutcome).toBe('pending');
    expect(first.matter.state).toBe('draft');
    expect(first.matter.businessObjectRefs).toEqual(['collaboration:colb-1']);
    // The capture bound the new matter to the collaboration.
    const context = await service.collaborationContext(ACTOR, 'colb-1');
    expect(context.matters.map((item) => item.matter.id)).toEqual([first.matter.id]);
    // Memory was seeded during capture.
    expect((await service.memory(ACTOR, first.matter.id)).memory.text).toBe('记忆');
    // Replay: same key + same body returns the same matter without a new write.
    const replay = await service.capture(ACTOR, command());
    expect(replay.matter.id).toBe(first.matter.id);
    expect(store.matters.size).toBe(1);
    // Same key with a different body is a request conflict.
    await expect(service.capture(ACTOR, command({ title: '改动' }))).rejects.toMatchObject({
      code: 'matter_capture_request_conflict'
    });
    // A different key captures a fresh matter even with the same body.
    const second = await service.capture(ACTOR, command({ requestKey: 'req-2' }));
    expect(second.matter.id).not.toBe(first.matter.id);
    expect(store.matters.size).toBe(2);
  });

  it('requires collaboration membership even for a replay', async () => {
    const store = new InMemoryMatterStore();
    store.joinCollaboration('colb-1', ACTOR.userId);
    const service = makeService(store);
    await expect(service.capture(OTHER, command())).rejects.toMatchObject({
      code: 'resource_not_found'
    });
  });

  it('validates the source matter snapshot and run reference', async () => {
    const store = new InMemoryMatterStore();
    store.joinCollaboration('colb-1', ACTOR.userId);
    const service = makeService(store);
    const source = await createMatter(service, '源事项');
    const captured = await service.capture(
      ACTOR,
      command({ sourceMatter: { matterId: source.id, rowVersion: 1, factRevision: 1 } })
    );
    expect(captured.matter.businessObjectRefs).toContain(`matter:${source.id}`);
    // A stale source snapshot conflicts.
    await service.update(ACTOR, {
      matterId: source.id,
      expectedRowVersion: 1,
      title: '源事项已改'
    });
    await expect(
      service.capture(
        ACTOR,
        command({
          requestKey: 'req-9',
          sourceMatter: { matterId: source.id, rowVersion: 1, factRevision: 1 }
        })
      )
    ).rejects.toMatchObject({ code: 'matter_conflict' });
    // A run reference must exist in this collaboration.
    await expect(
      service.capture(ACTOR, command({ requestKey: 'req-10', sourceRunId: 'run-missing' }))
    ).rejects.toMatchObject({ code: 'resource_not_found' });
    store.addSourceRun(ACTOR.tenantId, 'run-1', 'colb-1');
    await expect(
      service.capture(ACTOR, command({ requestKey: 'req-11', sourceRunId: 'run-1' }))
    ).resolves.toMatchObject({ goalOutcome: 'pending' });
  });

  it('degrades honestly when a goal checkpoint is attached (authority not yet bound)', async () => {
    const store = new InMemoryMatterStore();
    store.joinCollaboration('colb-1', ACTOR.userId);
    const service = makeService(store);
    await expect(
      service.capture(
        ACTOR,
        command({ goal: { goalId: 'goal-1', runId: 'run-1', checkpointVersion: 1 } })
      )
    ).rejects.toMatchObject({ code: 'matter_unavailable' });
  });
});

describe('MatterService collaboration entry + context', () => {
  it('opens a working conversation once and reuses it afterwards', async () => {
    const store = new InMemoryMatterStore();
    const service = makeService(store);
    const matter = await createMatter(service);
    const entry = await service.openCollaboration(ACTOR, matter.id);
    expect(entry.created).toBe(true);
    expect(entry.collaborationId).toMatch(/^session-/);
    expect(store.entryCollaborations.get(entry.collaborationId)).toMatchObject({
      tenantId: ACTOR.tenantId,
      ownerId: ACTOR.userId,
      title: matter.title
    });
    // The compatibility field identifies the Session bound to the matter.
    const context = await service.collaborationContext(ACTOR, entry.collaborationId);
    expect(context.mode).toBe('matter_selected');
    expect(context.matters[0]?.purposeReadiness).toBe('needs_goal');
    // Second open reuses the same conversation.
    const reopened = await service.openCollaboration(ACTOR, matter.id);
    expect(reopened).toMatchObject({ collaborationId: entry.collaborationId, created: false });
  });

  it('rejects entry for non-owners and invalid ids', async () => {
    const store = new InMemoryMatterStore();
    const service = makeService(store);
    const matter = await createMatter(service);
    await service.addMember(ACTOR, {
      matterId: matter.id,
      principalId: OTHER.userId,
      role: 'contributor'
    });
    await expect(service.openCollaboration(OTHER, matter.id)).rejects.toMatchObject({
      code: 'matter_collaboration_entry_unavailable'
    });
    // Blank ids are invalid; an unknown-but-well-formed id is simply absent
    // (the legacy entry does not pattern-check the id).
    await expect(service.openCollaboration(ACTOR, '   ')).rejects.toMatchObject({
      code: 'matter_invalid'
    });
    await expect(service.openCollaboration(ACTOR, 'bad id')).rejects.toMatchObject({
      code: 'resource_not_found'
    });
  });

  it('reports the collaboration context modes from bindings', async () => {
    const store = new InMemoryMatterStore();
    store.joinCollaboration('colb-9', ACTOR.userId);
    const service = makeService(store);
    const empty = await service.collaborationContext(ACTOR, 'colb-9');
    expect(empty.mode).toBe('free');
    const first = await createMatter(service, '甲');
    const second = await createMatter(service, '乙', 'draft');
    await service.bindCollaboration(ACTOR, { collaborationId: 'colb-9', matterId: first.id });
    expect((await service.collaborationContext(ACTOR, 'colb-9')).mode).toBe('matter_selected');
    await service.bindCollaboration(ACTOR, { collaborationId: 'colb-9', matterId: second.id });
    const multi = await service.collaborationContext(ACTOR, 'colb-9');
    expect(multi.mode).toBe('multiple_matters');
    expect(multi.matters.map((item) => item.purposeReadiness).sort()).toEqual([
      'exploratory',
      'needs_goal'
    ]);
    // Duplicate bindings conflict; unbind returns the removed binding.
    await expect(
      service.bindCollaboration(ACTOR, { collaborationId: 'colb-9', matterId: first.id })
    ).rejects.toMatchObject({ code: 'matter_conflict' });
    const unbound = await service.unbindCollaboration(ACTOR, {
      collaborationId: 'colb-9',
      matterId: second.id
    });
    expect(unbound.matterId).toBe(second.id);
    expect((await service.collaborationContext(ACTOR, 'colb-9')).mode).toBe('matter_selected');
    await expect(
      service.unbindCollaboration(ACTOR, { collaborationId: 'colb-9', matterId: second.id })
    ).rejects.toMatchObject({ code: 'resource_not_found' });
  });
});
