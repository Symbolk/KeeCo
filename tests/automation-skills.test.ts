import { expect, it } from 'vitest';
import { Context } from '@keeco/cordis';
import { InMemorySkillStore, SkillService } from '@keeco/skills';
import { newEntityId } from '@keeco/ids';
import { automationSkill, createAutomationSkillsPlugin } from '@keeco/automation/skills';

it('publishes package instructions without duplicates, retains revocation, and closes with Cordis', async () => {
  const service = new SkillService(new InMemorySkillStore());
  const tenantId = newEntityId(),
    ctx = new Context();
  const fiber = ctx.plugin(createAutomationSkillsPlugin(service));
  await fiber;
  const catalog = ctx.automationSkills;
  try {
    await Promise.all([catalog.ensure(tenantId), catalog.ensure(tenantId)]);
    const rows = await service.listSkills(tenantId);
    expect(rows).toHaveLength(1);
    const skill = rows[0]!;
    expect((await service.readInstruction(tenantId, skill.latestRevisionId!)).text.trim()).toBe(
      automationSkill.instruction.trim()
    );
    await catalog.ensure(tenantId);
    expect((await service.getSkill(tenantId, { id: skill.id })).latestRevisionId).toBe(
      skill.latestRevisionId
    );
    expect(await service.listSkills(newEntityId())).toEqual([]);
    await service.revokeRevision({
      tenantId,
      revisionId: skill.latestRevisionId!,
      actor: newEntityId(),
      reasonCode: 'test-withdrawn'
    });
    await catalog.ensure(tenantId);
    expect((await service.getSkill(tenantId, { id: skill.id })).latestRevisionRevoked).toBe(true);
  } finally {
    await fiber.dispose();
  }
  await expect(catalog.ensure(tenantId)).rejects.toThrow('automation_skills_unavailable');
});
