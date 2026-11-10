import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { newEntityId } from '@keeco/ids';
import { snapshotLoadedSkills } from '../packages/execution-plane/src/harness/skill-snapshot.js';
import { recordSessionSkillAdoption } from '@keeco/execution-plane';
import {
  createMemorySessionCore,
  InMemorySessionStore,
  SessionItemProjection,
  withSessionActivity
} from '@keeco/session';

describe('skill activation snapshots', () => {
  it.each(['hub', 'external'] as const)(
    'only attributes uniquely matched revision bytes, preserving %s reference placement',
    (sourceTrust) => {
      const skillId = newEntityId(),
        revisionId = newEntityId();
      const pins = [{ skillId, revisionId }];
      expect(
        snapshotLoadedSkills(pins, ['anonymous', { revisionId: newEntityId(), text: 'other' }])
      ).toEqual([]);
      expect(snapshotLoadedSkills(pins, [{ revisionId, text: '' }])).toEqual([]);
      expect(
        snapshotLoadedSkills(pins, [
          { revisionId, text: 'one' },
          { revisionId, text: 'two' }
        ])
      ).toEqual([]);
      expect(snapshotLoadedSkills(pins, [{ revisionId, text: '技能内容', sourceTrust }])).toEqual([
        {
          skillId,
          revisionId,
          digest: createHash('sha256').update('技能内容').digest('hex'),
          characters: 4,
          placement: 'reference',
          stage: 'registered'
        }
      ]);
    }
  );
  it('replays one immutable fact and reads snapshots without consulting the current catalog', async () => {
    const store = new InMemorySessionStore(createMemorySessionCore());
    const tenantId = newEntityId(),
      sessionId = newEntityId(),
      runId = newEntityId();
    await store.createSession({
      tenantId,
      sessionId,
      workspaceId: newEntityId(),
      ownerType: 'human',
      ownerId: newEntityId(),
      title: '技能核验',
      now: new Date()
    });
    const pin = { skillId: newEntityId(), revisionId: newEntityId() };
    const snapshot = snapshotLoadedSkills(
      [pin],
      [{ revisionId: pin.revisionId, text: '固定内容' }]
    )[0]!;
    const input = {
      tenantId,
      runId,
      context: { sessionId },
      skills: [{ ...pin, name: '固定技能', snapshot }]
    };
    await recordSessionSkillAdoption(store, input);
    await recordSessionSkillAdoption(store, input);
    await new SessionItemProjection({ store }).advance({ tenantId }, sessionId);
    const items = await store.listItems({ tenantId }, sessionId);
    expect(items).toHaveLength(1);
    expect(withSessionActivity(items[0]!).payload).toMatchObject({
      activity: { skillSnapshot: snapshot }
    });
    // A new run using a new revision produces its own fact; old bytes do not drift.
    const newer = { skillId: pin.skillId, revisionId: newEntityId() };
    await recordSessionSkillAdoption(store, {
      ...input,
      runId: newEntityId(),
      skills: [
        {
          ...newer,
          snapshot: snapshotLoadedSkills(
            [newer],
            [{ revisionId: newer.revisionId, text: '新的内容' }]
          )[0]!
        }
      ]
    });
    await new SessionItemProjection({ store }).advance({ tenantId }, sessionId);
    expect(
      withSessionActivity((await store.listItems({ tenantId }, sessionId))[0]!).payload
    ).toMatchObject({ activity: { skillSnapshot: snapshot } });
  });
});
