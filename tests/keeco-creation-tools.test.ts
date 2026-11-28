import { Context } from '@keeco/cordis';
import type { RunRecord } from '@keeco/agent-runtime';
import { newEntityId } from '@keeco/ids';
import { afterEach, expect, it, vi } from 'vitest';
import { ownKeeCoCreationTools } from '@keeco/plugins/authoring';
import type { KeeCoCreationCandidate, KeeCoCreationSource } from '@keeco/contracts';

const contexts: Context[] = [];
afterEach(async () => {
  for (const ctx of contexts.splice(0)) await ctx.fiber.dispose();
});
async function setup() {
  const ctx = new Context();
  contexts.push(ctx);
  const actor = {
    tenantId: newEntityId(),
    userId: newEntityId(),
    ownerId: newEntityId(),
    sessionId: newEntityId()
  };
  const candidate: KeeCoCreationCandidate = {
    id: newEntityId(),
    createdAt: new Date().toISOString(),
    digest: 'sha256:' + 'a'.repeat(64),
    kind: 'Skill',
    title: 'Review',
    version: '1.0.0',
    baseId: null,
    release: null,
    files: [{ path: 'SKILL.md', text: 'a'.repeat(30000) }],
    changes: [],
    members: [],
    operations: [],
    permissions: [],
    dependencies: []
  };
  const service = {
    current: vi.fn(async () => candidate),
    sources: vi.fn(async (): Promise<KeeCoCreationSource[]> => []),
    importSource: vi.fn(async () => candidate),
    generate: vi.fn(async () => candidate)
  };
  let tools: ReturnType<typeof ownKeeCoCreationTools> = [];
  const fiber = ctx.plugin({
    name: 'creation-test',
    apply(ctx) {
      tools = ownKeeCoCreationTools(ctx, { actor: async () => actor, service });
    }
  });
  await fiber;
  return { actor, candidate, service, tools, fiber, run: {} as RunRecord };
}

it('binds requests to trusted dispatch identity and returns a bounded review summary', async () => {
  const { actor, service, tools, run } = await setup();
  const tool = tools.find((tool) => tool.id === 'creation.generate')!;
  const input = { kind: 'Skill', baseId: null, brief: 'A reusable review skill' };
  const result = await tool.run(input, run, undefined, { callId: 'trusted-call' });
  expect(service.generate).toHaveBeenCalledWith(
    actor,
    actor.sessionId,
    { ...input, requestKey: 'trusted-call' },
    expect.any(AbortSignal)
  );
  expect(JSON.stringify(result).length).toBeLessThan(2000);
  expect(result.candidate).toMatchObject({
    verification: { structure: 'passed', execution: 'not_run' },
    release: null
  });
  await expect(tool.run(input, run)).rejects.toThrow('宿主调用身份');
});

it('allows bounded file continuation and rejects invented paths', async () => {
  const { tools, run } = await setup();
  const tool = tools.find((tool) => tool.id === 'creation.read')!;
  const result = await tool.run({ path: 'SKILL.md', offset: 12000, limit: 12000 }, run);
  expect(result).toMatchObject({ offset: 12000, totalCharacters: 30000, nextOffset: 24000 });
  expect(String(result.text)).toHaveLength(12000);
  await expect(tool.run({ path: 'invented.md' }, run)).rejects.toThrow('没有此文件');
});

it('pages matching owned resources and skips the catalog read if no kind is requested', async () => {
  const { candidate, tools, service, run } = await setup();
  const tool = tools.find((tool) => tool.id === 'creation.catalog')!;
  service.sources.mockResolvedValue(
    ['Handoff one', 'Other', 'Handoff two'].map((title) => ({
      title,
      kind: 'Skill',
      resourceId: newEntityId(),
      revisionId: newEntityId()
    }))
  );
  expect((await tool.run({}, run)).current).toMatchObject({ id: candidate.id });
  expect(service.sources).not.toHaveBeenCalled();
  const page = await tool.run({ kind: 'Skill', query: 'HANDOFF', limit: 1 }, run);
  expect(page).toMatchObject({
    sources: [{ title: 'Handoff one' }],
    sourceCount: 2,
    nextOffset: 1
  });
  const next = await tool.run({ kind: 'Skill', query: 'handoff', offset: page.nextOffset }, run);
  expect(next).toMatchObject({
    sources: [{ title: 'Handoff two' }],
    sourceCount: 2,
    nextOffset: null
  });
});

it('sends an exact edit with a trusted request identity and without a model baseline argument', async () => {
  const { actor, candidate, run, service, tools } = await setup();
  const tool = tools.find((tool) => tool.id === 'creation.edit')!;
  const input = {
    kind: 'Skill',
    previousId: candidate.id,
    brief: 'Change the heading',
    edits: [{ path: 'SKILL.md', find: 'Review', replace: 'Review queue' }]
  };
  await tool.run(input, run, undefined, { callId: 'exact-change' });
  expect(service.generate).toHaveBeenCalledWith(
    actor,
    actor.sessionId,
    { ...input, requestKey: 'exact-change' },
    expect.any(AbortSignal)
  );
});

it('removes execution authority when the plugin owner is disposed', async () => {
  const { tools, fiber, run, service } = await setup();
  await fiber.dispose();
  await expect(tools[0]!.run({}, run)).rejects.toThrow('builtin_plugin_disposed');
  expect(service.current).not.toHaveBeenCalled();
});
