import { beforeEach, describe, expect, it } from 'vitest';
import { newEntityId } from '@keeco/ids';
import { InMemorySkillStore, SkillService } from '@keeco/skills';
import { serializeTaskProfile, type BrowserTaskProfile } from '@keeco/browser-use';
import {
  createTaskFlowStore,
  type TaskFlowStore
} from '../../apps/api/src/interaction-task-flows.js';

/**
 * WP13 step 1 + step 3 — the TaskFlowStore adapter over the REAL SkillService
 * (InMemory store): draft → publish → read round-trip, both validation gates
 * (flow-memory refusal at save, offline report at publish), rollback with
 * pinned frozen reads, CAS, ownership and idempotent republish. The Skill
 * system keeps the revision authority — these cases assert the adapter's
 * contract, not Skill internals (those live in tests/skills.test.ts).
 */

const T0 = new Date('2026-10-16T00:00:00Z');
const TENANT = 'tenant-flow';
const OWNER = 'user-owner';
const OTHER = 'user-other';

const profile: BrowserTaskProfile = {
  name: '周报数据抓取',
  description: '登录内部系统导出上周指标',
  parameters: [{ name: 'weekOffset', description: '0 = 本周', required: true, defaultValue: '0' }],
  preconditions: [{ kind: 'login_required', detail: '需要有效登录态' }],
  verifier: { steps: ['打开导出页', '确认下载完成'] },
  takeoverPoints: [{ on: 'login_expired', instruction: '通知属主重新登录' }],
  instructions: '打开报表页，选择时间范围，点击导出。'
};

describe('task flow store over the Skill system', () => {
  let skills: SkillService;
  let flows: TaskFlowStore;
  let skillId: string;
  let skillKey: string;

  beforeEach(async () => {
    skills = new SkillService(new InMemorySkillStore(), () => T0);
    flows = createTaskFlowStore({ skills });
    const skill = await flows.createTaskFlow({
      tenantId: TENANT,
      ownerUserId: OWNER,
      name: profile.name,
      description: profile.description
    });
    skillId = skill.id;
    skillKey = skill.key;
  });

  it('creates flows under the browser-flow key prefix and lists only flows', async () => {
    expect(skillKey).toMatch(/^browser-flow\./);
    await skills.createSkill({
      tenantId: TENANT,
      key: 'oss.hand-authored',
      name: 'X',
      actor: OWNER
    });
    const list = await flows.listTaskFlows(TENANT);
    expect(list).toHaveLength(1);
    expect(list[0]!.id).toBe(skillId);
  });

  it('round-trips draft → publish → read with the profile intact', async () => {
    await flows.saveDraft({ tenantId: TENANT, ownerUserId: OWNER, skillId, profile });
    const published = await flows.publishTaskFlow({ tenantId: TENANT, skillId, actor: OWNER });
    expect(published.action).toBe('created');
    expect(published.validation.passed).toBe(true);
    const snapshot = await flows.readTaskFlow({ tenantId: TENANT, skillId });
    expect(snapshot.profile).toEqual(profile);
    expect(snapshot.revisionId).toBe(published.revision.id);
    expect(snapshot.manifestDigest).toBe(published.revision.manifestDigest);
  });

  it('saves a session-sourced draft after which publish still works', async () => {
    const sessionId = newEntityId();
    const draft = await flows.saveDraft({
      tenantId: TENANT,
      ownerUserId: OWNER,
      skillId,
      profile,
      sessionId
    });
    expect(draft.sourceRef).toBe(`session:${sessionId}`);
    const published = await flows.publishTaskFlow({ tenantId: TENANT, skillId, actor: OWNER });
    expect(published.action).toBe('created');
  });

  it('REFUSES a secret at draft time — it never enters flow memory', async () => {
    await expect(
      flows.saveDraft({
        tenantId: TENANT,
        ownerUserId: OWNER,
        skillId,
        profile: { ...profile, instructions: 'password: hunter2secret 然后继续' }
      })
    ).rejects.toMatchObject({
      code: 'flow_memory_refused'
    });
  });

  it('REFUSES a stale run coordinate at draft time', async () => {
    await expect(
      flows.saveDraft({
        tenantId: TENANT,
        ownerUserId: OWNER,
        skillId,
        profile: { ...profile, verifier: { steps: ['点击 image:x=320,y=240'] } }
      })
    ).rejects.toMatchObject({ code: 'flow_memory_refused' });
  });

  it('refuses to publish a generic-route draft that is not a flow document', async () => {
    // A draft written through the ordinary skill routes (any content):
    await skills.putDraft({
      tenantId: TENANT,
      skillId,
      ownerUserId: OWNER,
      sourceRef: 'experience:manual',
      sourceDigest: `sha256:${'a'.repeat(64)}`,
      content: '# 普通技能文档\n\n没有流程块。\n',
      expectedContentDigest: null
    });
    await expect(
      flows.publishTaskFlow({ tenantId: TENANT, skillId, actor: OWNER })
    ).rejects.toMatchObject({ code: 'draft_not_a_task_flow' });
  });

  it('refuses to publish a valid-shaped draft that fails offline validation', async () => {
    // Sneak a secret in through the generic draft path (the adapter's own
    // saveDraft would refuse earlier): publish must still gate on the
    // server-side recomputed report.
    const dirty = { ...profile, instructions: 'apiKey: sk-live-abcdef123456' };
    await skills.putDraft({
      tenantId: TENANT,
      skillId,
      ownerUserId: OWNER,
      sourceRef: 'experience:manual',
      sourceDigest: `sha256:${'b'.repeat(64)}`,
      content: serializeTaskProfile(dirty),
      expectedContentDigest: null
    });
    await expect(
      flows.publishTaskFlow({ tenantId: TENANT, skillId, actor: OWNER })
    ).rejects.toMatchObject({ code: 'flow_offline_validation_failed' });
  });

  it('refuses publish/rollback from a non-owner', async () => {
    await flows.saveDraft({ tenantId: TENANT, ownerUserId: OWNER, skillId, profile });
    await expect(
      flows.publishTaskFlow({ tenantId: TENANT, skillId, actor: OTHER })
    ).rejects.toMatchObject({ code: 'task_flow_not_owner' });
    const published = await flows.publishTaskFlow({ tenantId: TENANT, skillId, actor: OWNER });
    await expect(
      flows.rollbackTaskFlow({
        tenantId: TENANT,
        skillId,
        revisionId: published.revision.id,
        actor: OTHER
      })
    ).rejects.toMatchObject({ code: 'task_flow_not_owner' });
  });

  it('republishing identical content is idempotent (skipped)', async () => {
    await flows.saveDraft({ tenantId: TENANT, ownerUserId: OWNER, skillId, profile });
    const first = await flows.publishTaskFlow({ tenantId: TENANT, skillId, actor: OWNER });
    const second = await flows.publishTaskFlow({ tenantId: TENANT, skillId, actor: OWNER });
    expect(second.action).toBe('skipped');
    expect(second.revision.id).toBe(first.revision.id);
  });

  it('rolls back to the previous revision; pinned reads keep frozen bytes', async () => {
    await flows.saveDraft({ tenantId: TENANT, ownerUserId: OWNER, skillId, profile });
    const v1 = await flows.publishTaskFlow({ tenantId: TENANT, skillId, actor: OWNER });
    const optimized: BrowserTaskProfile = {
      ...profile,
      instructions: '优化后的步骤：直达导出按钮。'
    };
    await flows.saveDraft({ tenantId: TENANT, ownerUserId: OWNER, skillId, profile: optimized });
    const v2 = await flows.publishTaskFlow({ tenantId: TENANT, skillId, actor: OWNER });
    expect(v2.revision.revisionNumber).toBe(2);
    // A run sealed its pin on v2's digests BEFORE the rollback (the read a
    // consumer does to freeze what it will execute).
    const v2Doc = await skills.readInstruction(TENANT, v2.revision.id, {});
    const pin = {
      manifestDigest: v2Doc.manifestDigest,
      entryContentDigest: v2Doc.entry.contentDigest
    };

    await flows.rollbackTaskFlow({
      tenantId: TENANT,
      skillId,
      revisionId: v2.revision.id,
      actor: OWNER
    });
    // Effective flow fell back to v1 …
    const effective = await flows.readTaskFlow({ tenantId: TENANT, skillId });
    expect(effective.revisionId).toBe(v1.revision.id);
    expect(effective.profile.instructions).toBe(profile.instructions);
    // … the pinned read still serves the revoked v2's FROZEN bytes to the
    // run that sealed them (B07/V92) …
    const frozen = await flows.readTaskFlow({
      tenantId: TENANT,
      skillId,
      revisionId: v2.revision.id,
      pinned: pin
    });
    expect(frozen.profile.instructions).toBe(optimized.instructions);
    // … and an UNPINNED read of the revoked revision refuses outright.
    await expect(
      flows.readTaskFlow({ tenantId: TENANT, skillId, revisionId: v2.revision.id })
    ).rejects.toMatchObject({ code: 'skill_revoked' });
  });

  it('reports task_flow_not_published once every revision is rolled back', async () => {
    await flows.saveDraft({ tenantId: TENANT, ownerUserId: OWNER, skillId, profile });
    const published = await flows.publishTaskFlow({ tenantId: TENANT, skillId, actor: OWNER });
    await flows.rollbackTaskFlow({
      tenantId: TENANT,
      skillId,
      revisionId: published.revision.id,
      actor: OWNER
    });
    await expect(flows.readTaskFlow({ tenantId: TENANT, skillId })).rejects.toMatchObject({
      code: 'task_flow_not_published'
    });
  });

  it('maps versions and refuses a revision from another flow', async () => {
    await flows.saveDraft({ tenantId: TENANT, ownerUserId: OWNER, skillId, profile });
    const published = await flows.publishTaskFlow({ tenantId: TENANT, skillId, actor: OWNER });
    const versions = await flows.listVersions(TENANT, skillId);
    expect(versions).toHaveLength(1);
    expect(versions[0]).toMatchObject({
      revisionId: published.revision.id,
      revisionNumber: 1,
      revoked: false,
      manifestDigest: published.revision.manifestDigest
    });
    expect(typeof versions[0]!.createdAt).toBe('string');

    const otherSkill = await flows.createTaskFlow({
      tenantId: TENANT,
      ownerUserId: OWNER,
      name: '另一个流程'
    });
    await flows.saveDraft({
      tenantId: TENANT,
      ownerUserId: OWNER,
      skillId: otherSkill.id,
      profile
    });
    await expect(
      flows.rollbackTaskFlow({
        tenantId: TENANT,
        skillId: otherSkill.id,
        revisionId: published.revision.id,
        actor: OWNER
      })
    ).rejects.toMatchObject({ code: 'task_flow_revision_mismatch' });
  });

  it('refuses a non-flow skill id with task_flow_not_found', async () => {
    const plain = await skills.createSkill({
      tenantId: TENANT,
      key: 'oss.not-a-flow',
      name: 'X',
      actor: OWNER
    });
    await expect(flows.readTaskFlow({ tenantId: TENANT, skillId: plain.id })).rejects.toMatchObject(
      { code: 'task_flow_not_found' }
    );
    await expect(
      flows.saveDraft({ tenantId: TENANT, ownerUserId: OWNER, skillId: plain.id, profile })
    ).rejects.toMatchObject({ code: 'task_flow_not_found' });
  });

  it('surfaces draft CAS conflicts as the Skill system does', async () => {
    await flows.saveDraft({ tenantId: TENANT, ownerUserId: OWNER, skillId, profile });
    // A stale expectedContentDigest (someone saved in between):
    await expect(
      flows.saveDraft({
        tenantId: TENANT,
        ownerUserId: OWNER,
        skillId,
        profile: { ...profile, description: 'second write' },
        expectedContentDigest: `sha256:${'c'.repeat(64)}`
      })
    ).rejects.toMatchObject({ code: 'skill_conflict' });
  });

  it('a repeat save WITHOUT an expectation overwrites cleanly (no null-digest trap)', async () => {
    // Regression: the adapter once converted "omitted expectation" into null
    // (create-only), which made every second save a spurious conflict.
    await flows.saveDraft({ tenantId: TENANT, ownerUserId: OWNER, skillId, profile });
    const second = await flows.saveDraft({
      tenantId: TENANT,
      ownerUserId: OWNER,
      skillId,
      profile: { ...profile, description: '修订说明' }
    });
    expect(second.contentDigest).toBeTruthy();
    const read = await flows.readDraft(TENANT, skillId, OWNER);
    expect(read.profile?.description).toBe('修订说明');
    // Explicit null keeps its create-only meaning: a save over an existing
    // draft with changed content refuses.
    await expect(
      flows.saveDraft({
        tenantId: TENANT,
        ownerUserId: OWNER,
        skillId,
        profile,
        expectedContentDigest: null
      })
    ).rejects.toMatchObject({ code: 'skill_conflict' });
  });
});
