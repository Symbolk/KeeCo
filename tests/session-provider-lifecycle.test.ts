import { Context } from '@keeco/cordis';
import { newEntityId } from '@keeco/ids';
import { type ExecutionPrincipal, type RunRecord } from '@keeco/agent-runtime';
import { type InstalledSkillEntry } from '@keeco/contracts';
import { SessionAgentProviders } from '@keeco/plugins/builtin/agents';
import { SessionSkillProviders } from '@keeco/plugins/builtin/skills';
import { skillInvocationMetadata } from '@keeco/imports';
import { expect, it, vi } from 'vitest';
import { workspaceSkillProvider } from '../apps/api/src/workspace-skill-provider.js';
import { deferred } from './helpers/resource-deferred.js';

const principal: ExecutionPrincipal = {
  tenantId: newEntityId(),
  workspaceId: newEntityId(),
  subject: { id: newEntityId(), kind: 'user' },
  source: 'trusted-local',
  delegatedBy: null
};
const actor = { tenantId: principal.tenantId, userId: principal.subject.id };
const skill: InstalledSkillEntry = {
  name: 'triage',
  source: { kind: 'imported', remoteAssetId: 'triage' },
  skillId: newEntityId(),
  state: 'ready',
  versions: [{ label: '1', selections: [{ skillId: newEntityId(), revisionId: newEntityId() }] }]
};

it('withdraws a plugin’s skill and delegation provider during a pending enumeration', async () => {
  const root = new Context();
  new SessionSkillProviders(root);
  new SessionAgentProviders(root);
  const gate = deferred<void>(),
    entered = deferred<void>();
  const plugin = root.plugin({
    name: 'fixture',
    inject: ['sessionSkills', 'sessionAgents'],
    apply(ctx) {
      ctx.sessionSkills.registerProvider('fixture', async (caller) => {
        expect(caller).toEqual(actor);
        entered.resolve();
        await gate.promise;
        return { data: [skill], unavailable: [] };
      });
      ctx.sessionAgents.registerProvider('fixture', async (caller) => {
        expect(caller).toEqual(principal);
        return [
          {
            kind: 'agent',
            id: 'delegate',
            agent: { agentId: newEntityId(), installationId: newEntityId() }
          }
        ];
      });
    }
  });
  try {
    await plugin.await();
    expect(await root.sessionAgents.list(principal)).toHaveLength(1);
    const pending = root.sessionSkills.list(actor);
    await entered.promise;
    await plugin.dispose();
    gate.resolve();
    expect((await pending).data).toEqual([]);
    expect(await root.sessionAgents.list(principal)).toEqual([]);
    expect((await root.sessionSkills.list(actor)).data).toEqual([]);
  } finally {
    gate.resolve();
    await root.fiber.dispose();
  }
});

it('applies per-caller invocation flags and rejects ambiguous short names', async () => {
  const root = new Context();
  new SessionSkillProviders(root);
  try {
    const disabled = skillInvocationMetadata(
      '---\nname: triage\ndisable-model-invocation: true\n---'
    );
    expect(disabled.invocation).toEqual({ model: false, user: true });
    expect(skillInvocationMetadata('---\nuser-invocable: false\n---').invocation).toEqual({
      model: true,
      user: false
    });
    expect(() => skillInvocationMetadata('---\nuser-invocable: "false"\n---')).toThrow();
    root.sessionSkills.registerProvider('fixture', async (caller) => ({
      data: caller.userId === actor.userId ? [{ ...skill, ...disabled }] : [],
      unavailable: []
    }));
    root.sessionSkills.registerProvider('offline', () => {
      throw Error('offline');
    });
    expect((await root.sessionSkills.list(actor)).unavailable).toEqual(['offline']);
    expect((await root.sessionSkills.get(actor, 'triage', 'user'))?.skillId).toBe(skill.skillId);
    await expect(root.sessionSkills.get(actor, 'triage', 'model')).rejects.toThrow('unavailable');
    expect(
      await root.sessionSkills.get({ ...actor, userId: 'other' }, 'triage', 'user')
    ).toBeUndefined();
    root.sessionSkills.registerProvider('second', async () => ({
      data: [{ ...skill, skillId: newEntityId() }],
      unavailable: []
    }));
    await expect(root.sessionSkills.get(actor, 'triage', 'user')).rejects.toThrow('ambiguous');
  } finally {
    await root.fiber.dispose();
  }
});

it('discloses only eligible working-directory headers and routes bodies to a versioned resource read', async () => {
  const run = {
    input: { principal, prompt: '/triage', sessionContext: { sessionId: newEntityId() } },
    binding: { workspaceSkillDiscovery: true }
  } as RunRecord;
  const list = vi.fn(async () => ({
    projectId: 'root',
    entries: [{ name: 'triage', kind: 'directory' as const, version: null, sizeBytes: null }],
    prefix: '.agents/skills',
    truncated: false,
    note: ''
  }));
  const text =
    '---\nname: triage\ndescription: project triage\ndisable-model-invocation: true\n---\nprivate marker';
  const read = vi.fn(async () => ({
    formatClass: 'text' as const,
    file: {
      version: 1,
      digest: 'hash',
      sizeBytes: text.length,
      updatedAt: '',
      lifecycle: 'alive' as const,
      path: '.agents/skills/triage/SKILL.md'
    },
    offset: 0,
    text,
    totalCharacters: text.length,
    nextOffset: null
  }));
  const allow = vi.fn(async () => {});
  const provider = workspaceSkillProvider({ list, read }, allow);
  const rows = await provider(run);
  expect(rows[0]?.file).toEqual({ path: '.agents/skills/triage/SKILL.md', expectedVersion: 1 });
  expect(JSON.stringify(rows)).not.toContain('private marker');
  expect(await provider({ ...run, input: { ...run.input, prompt: 'hi' } })).toEqual([]);
  list.mockClear();
  expect(await provider({ ...run, parentRunId: 'parent' })).toEqual([]);
  expect(list).not.toHaveBeenCalled();
  allow.mockRejectedValueOnce(Error('denied'));
  await expect(provider(run)).rejects.toThrow('denied');
});
