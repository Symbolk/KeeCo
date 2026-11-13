import { expect, it } from 'vitest';
import { newEntityId } from '@keeco/ids';
import { SkillService, InMemorySkillStore } from '@keeco/skills';
import { skillAuthorityOf } from '@keeco/execution-plane';
import {
  ExecutionBindingAuthority,
  buildExecutionBinding,
  isBindingIntact,
  type BoundSkill,
  type ExecutionBinding,
  type SkillAuthority
} from '@keeco/agent-runtime';
import { sessionSubmissionRequestSchema } from '@keeco/contracts';

async function fixture() {
  const service = new SkillService(new InMemorySkillStore());
  const skill = await service.createFromInstruction({
    tenantId: 'isolated',
    actor: 'test',
    name: 'Review',
    instruction: 'Review these exact bytes.'
  });
  const adapter = skillAuthorityOf(service);
  const view = await adapter.getRevision('isolated', skill.latestRevisionId!);
  const storeInstallation = {
    installationId: newEntityId(),
    installationRevisionId: newEntityId(),
    itemId: newEntityId(),
    versionId: newEntityId(),
    artifactDigest: `sha256:${'a'.repeat(64)}`,
    publicationDigest: view.publicationDigest!
  };
  const pin = {
    skillId: skill.id,
    revisionId: skill.latestRevisionId!,
    revisionSourceDigest: view.sourceDigest,
    manifestDigest: view.manifestDigest,
    entryContentDigest: view.entryContentDigest,
    storeInstallation
  };
  const binding = buildExecutionBinding({
    agent: null,
    principal: {
      tenantId: 'isolated',
      workspaceId: 'isolated',
      subject: { kind: 'user', id: newEntityId() },
      source: 'trusted-local',
      delegatedBy: null
    },
    skills: [pin],
    model: null,
    tools: [],
    budget: { maxCalls: 4, maxAttemptsPerCall: 2, runDeadlineMs: 60_000 },
    targetRequirements: { networkPolicy: null, deploymentTarget: null, sandboxProvider: null },
    compilerVersion: 'execution-binding-compiler/v1'
  });
  const authority = (skills: SkillAuthority) =>
    new ExecutionBindingAuthority({
      account: null,
      services: null,
      agents: null,
      model: null,
      skills,
      plugins: null,
      targets: [],
      scope: { tenantId: 'isolated', workspaceId: 'isolated' }
    });
  return { service, skill, adapter, binding, pin, authority };
}

it('retains the explicit installation reference in Session input', () => {
  const storeInstallationId = newEntityId();
  const input = sessionSubmissionRequestSchema.parse({
    submissionToken: 'x'.repeat(32),
    kind: 'advance',
    content: [{ type: 'text', text: 'Review' }],
    skills: [{ skillId: newEntityId(), revisionId: newEntityId(), storeInstallationId }]
  });
  expect(input.skills?.[0]).toHaveProperty('storeInstallationId', storeInstallationId);
});

it('covers installation provenance in the immutable binding digest and preserves it through serialization', async () => {
  const f = await fixture();
  const stored = JSON.parse(JSON.stringify(f.binding)) as ExecutionBinding;
  expect(stored.skills[0]?.storeInstallation).toEqual(f.pin.storeInstallation);
  expect(isBindingIntact(stored)).toBe(true);
  const changed = {
    ...stored,
    skills: [
      { ...f.pin, storeInstallation: { ...f.pin.storeInstallation, installationId: newEntityId() } }
    ]
  };
  expect(isBindingIntact(changed)).toBe(false);
});

it('refuses store pins without a current installation authority but retains legacy frozen pins', async () => {
  const f = await fixture();
  expect(await f.authority(f.adapter).instructionsFor(f.binding)).toMatchObject({
    ok: false,
    reason: 'missing_service'
  });
  const { storeInstallation: _origin, ...legacy } = f.pin;
  await f.service.revokeRevision({
    tenantId: 'isolated',
    revisionId: f.pin.revisionId,
    actor: 'test',
    reasonCode: 'withdrawn'
  });
  expect(
    await f
      .authority(f.adapter)
      .instructionsFor(buildExecutionBinding({ ...f.binding, skills: [legacy] }))
  ).toMatchObject({ ok: true, instructions: [{ text: 'Review these exact bytes.' }] });
});

it('rechecks installation after the real skill read and refuses revocation during assembly', async () => {
  const f = await fixture();
  let allowed = true;
  let reads = 0;
  const installed = {
    ...f.adapter,
    async assertInstallation(_principal: unknown, pin: BoundSkill) {
      expect(pin).toEqual(f.pin);
      if (!allowed) throw new Error('installation revoked');
    },
    async getInstruction(...args: Parameters<SkillAuthority['getInstruction']>) {
      reads++;
      const bytes = await f.adapter.getInstruction(...args);
      allowed = false;
      return bytes;
    }
  };
  expect(await f.authority(installed).instructionsFor(f.binding)).toMatchObject({
    ok: false,
    reason: 'skill_revoked'
  });
  expect(reads).toBe(1);
  expect(await f.authority(installed).instructionsFor(f.binding)).toMatchObject({
    ok: false,
    reason: 'skill_revoked'
  });
  expect(reads).toBe(1);
});
