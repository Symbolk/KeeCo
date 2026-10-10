import { describe, expect, it } from 'vitest';
import { newEntityId } from '@keeco/ids';
import { InMemorySkillStore, SkillService, sha256Digest } from '@keeco/skills';

describe('Session-created Skill drafts', () => {
  it('checks the reviewed draft again inside the publication transaction', async () => {
    const skills = new SkillService(new InMemorySkillStore());
    const skill = await skills.createSkill({
      tenantId: 'personal',
      actor: 'owner',
      key: 'guarded',
      name: '周报'
    });
    const input = {
      tenantId: 'personal',
      skillId: skill.id,
      ownerUserId: 'owner',
      sessionId: newEntityId(),
      sourceDigest: sha256Digest('input'),
      content: '# Reviewed',
      expectedContentDigest: null
    };
    const draft = await skills.putSessionDraft(input);
    await skills.putSessionDraft({
      ...input,
      expectedContentDigest: draft.contentDigest,
      content: '# New content'
    });
    await expect(
      skills.publishRevision({
        tenantId: 'personal',
        actor: 'owner',
        skillId: skill.id,
        manifest: {
          instructionTemplate: draft.content,
          inputSchemaDigest: sha256Digest('{}'),
          outputSchemaDigest: sha256Digest('{}'),
          operations: ['execute']
        },
        expectedLatestRevisionId: null,
        expectedDraft: {
          ownerUserId: 'owner',
          contentDigest: draft.contentDigest,
          name: '周报',
          description: ''
        }
      })
    ).rejects.toMatchObject({ code: 'skill_conflict' });
    expect(await skills.listRevisions('personal', skill.id)).toHaveLength(0);
  });
  it('accepts trusted Session provenance without fabricating an experience or publishing', async () => {
    const store = new InMemorySkillStore();
    const skills = new SkillService(store);
    const skill = await skills.createSkill({
      tenantId: 'personal',
      actor: 'owner',
      key: 'draft',
      name: '周报'
    });
    const sessionId = newEntityId();
    const input = {
      tenantId: 'personal',
      skillId: skill.id,
      ownerUserId: 'owner',
      sessionId,
      sourceDigest: sha256Digest('human input'),
      content: '# 周报\n根据资料写周报。',
      expectedContentDigest: null
    };
    const draft = await skills.putSessionDraft(input);
    expect(draft.sourceRef).toBe(`session:${sessionId}`);
    expect((await skills.getSkill('personal', { id: skill.id })).latestRevisionId).toBeNull();
    expect(await skills.listRevisions('personal', skill.id)).toHaveLength(0);
    await expect(skills.putDraft(draft)).rejects.toMatchObject({ code: 'invalid_draft' });
    await expect(
      skills.putSessionDraft({ ...input, ownerUserId: 'someone-else' })
    ).rejects.toMatchObject({ code: 'invalid_draft' });
    await expect(skills.putSessionDraft({ ...input, sessionId: 'fake' })).rejects.toMatchObject({
      code: 'invalid_draft'
    });
  });

  it('rejects concurrent stale edits and accepts an exact lost-response retry', async () => {
    const skills = new SkillService(new InMemorySkillStore());
    const skill = await skills.createSkill({
      tenantId: 'personal',
      actor: 'owner',
      key: 'draft',
      name: '周报'
    });
    const input = {
      tenantId: 'personal',
      skillId: skill.id,
      ownerUserId: 'owner',
      sessionId: newEntityId(),
      sourceDigest: sha256Digest('human input'),
      content: '# 周报',
      expectedContentDigest: null
    };
    const initial = await skills.putSessionDraft(input);
    expect((await skills.putSessionDraft(input)).contentDigest).toBe(initial.contentDigest);
    const changed = {
      ...input,
      expectedContentDigest: initial.contentDigest,
      content: '# 中文周报'
    };
    const next = await skills.putSessionDraft(changed);
    expect((await skills.putSessionDraft(changed)).contentDigest).toBe(next.contentDigest);
    await expect(
      skills.putSessionDraft({ ...changed, content: '# another edit' })
    ).rejects.toMatchObject({ code: 'skill_conflict' });
    await expect(
      skills.putSessionDraft({ ...input, content: '# create over existing' })
    ).rejects.toMatchObject({ code: 'skill_conflict' });
    expect((await skills.getDraft('personal', skill.id, 'owner'))?.content).toBe(changed.content);
  });
});
