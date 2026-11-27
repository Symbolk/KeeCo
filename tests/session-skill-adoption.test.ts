import { describe, expect, it } from 'vitest';
import type { BoundTool, CallRecord } from '@keeco/agent-runtime';
import { SessionAdvance, type RunFacts } from '@keeco/execution-plane';
import {
  createMemorySessionCore,
  InMemorySessionStore,
  InMemorySessionAdmission,
  SessionService,
  SessionItemProjection
} from '@keeco/session';

async function fixture(
  input: Record<string, unknown>,
  kind: CallRecord['kind'] = 'model',
  named = true,
  tools: readonly BoundTool[] = []
) {
  const core = createMemorySessionCore();
  const store = new InMemorySessionStore(core);
  const admission = new InMemorySessionAdmission(core);
  const scope = { tenantId: 'tenant' };
  const at = new Date('2026-10-03T08:00:00Z');
  await store.createSession({
    ...scope,
    sessionId: 'session',
    workspaceId: 'workspace',
    ownerType: 'human',
    ownerId: 'owner',
    title: '',
    now: at
  });
  await store.setMainRun(scope, 'session', 'run');
  const call: CallRecord = {
    id: 'call',
    runId: 'run',
    taskId: 'task',
    idempotencyKey: 'call',
    generation: 0,
    deadlineAt: null,
    kind,
    status: 'succeeded',
    capabilityId: kind === 'model' ? 'model.generate' : 'tool',
    capabilityVersion: '1',
    input,
    result: { content: '', toolCalls: [] },
    error: null,
    createdAt: at,
    updatedAt: at,
    attemptCount: 1,
    sideEffect: 'none'
  };
  const calls = [call];
  const run: RunFacts = {
    runId: 'run',
    status: 'running',
    executionKind: 'legacy',
    runRole: 'root',
    output: null,
    failure: null,
    sourceInputSeq: 3,
    answeringInputSeq: 5,
    tools,
    calls,
    skills: [
      {
        skillId: 'internal-skill-id',
        revisionId: 'revision',
        ...(named ? { name: '材料摘要', description: '根据材料总结' } : {})
      }
    ]
  };
  const service = new SessionService({
    store,
    admission,
    execution: {
      preflight: async () => ({ ok: true }),
      submitRun: async () => ({ outcome: 'refused', reason: 'not used' }),
      cancelRun: async () => true
    }
  });
  const advance = new SessionAdvance({
    store,
    admission,
    service,
    runs: { getRun: async () => run }
  });
  const project = async (eventType = 'skill.applied') => {
    await advance.refreshActivity(scope, 'session');
    await new SessionItemProjection({ store }).advance(scope, 'session');
    return (await store.listItems(scope, 'session'))
      .map((item) => ({ ...item, payload: item.payload as Record<string, unknown> }))
      .filter((item) => item.payload['lastEventType'] === eventType);
  };
  return { project, calls };
}
const applied = {
  context: { appliedSkills: [{ skillId: 'internal-skill-id', revisionId: 'revision' }] }
};

describe('skill adoption from durable model inputs', () => {
  it('preserves the actual model-input snapshot when projecting a sealed skill', async () => {
    const snapshot = {
      skillId: 'internal-skill-id',
      revisionId: 'revision',
      digest: 'a'.repeat(64),
      characters: 24,
      placement: 'instructions',
      stage: 'model-input'
    };
    const f = await fixture({ context: { appliedSkills: [snapshot] } });
    const rows = await f.project();
    expect(JSON.parse(String(rows[0]?.payload['detail'])).snapshot).toEqual(snapshot);
    expect(await f.project()).toEqual(rows);
  });
  it('projects the actual loaded skill once across calls and repeated recovery passes', async () => {
    const f = await fixture(applied);
    const first = await f.project();
    expect(first).toHaveLength(1);
    expect(first[0]?.payload).toMatchObject({
      title: '载入技能 材料摘要',
      status: 'succeeded',
      sourceInputSeq: 3,
      answeringInputSeq: 5,
      timelineAt: '2026-10-03T08:00:00.000Z'
    });
    expect(JSON.parse(String(first[0]?.payload['detail']))).toMatchObject({
      name: '材料摘要',
      adoption: 'prompt_context'
    });
    f.calls.push({
      ...f.calls[0]!,
      id: 'second-call',
      createdAt: new Date('2026-10-03T08:01:00Z')
    });
    expect(await f.project()).toEqual(first);
    expect(await f.project()).toEqual(first);
  });
  it('persists plugin adoption visibility and answering turn independently during refresh', async () => {
    const f = await fixture({}, 'model', true, [
      {
        capability: 'fixture.plugin',
        capabilityVersion: '1',
        operations: ['read'],
        plugin: {
          installationId: 'plugin-installation',
          installationControlVersion: 2,
          packageKey: 'fixture-package',
          packageVersion: '1.0.0',
          packageDigest: `sha256:${'a'.repeat(64)}`
        }
      }
    ]);
    const first = await f.project('plugin.applied');
    expect(first).toHaveLength(1);
    expect(first[0]?.payload).toMatchObject({
      title: '载入插件 fixture-package',
      sourceInputSeq: 3,
      answeringInputSeq: 5
    });
    expect(await f.project('plugin.applied')).toEqual(first);
  });
  it.each([
    {
      capabilityId: 'tools.load',
      status: 'succeeded',
      loadedTools: ['browser.open'],
      expectPlugin: false
    },
    {
      capabilityId: 'other.capability',
      status: 'succeeded',
      loadedTools: ['optional.search'],
      expectPlugin: false
    },
    {
      capabilityId: 'tools.load',
      status: 'failed',
      loadedTools: ['optional.search'],
      expectPlugin: false
    },
    {
      capabilityId: 'tools.load',
      status: 'succeeded',
      loadedTools: ['optional.search'],
      expectPlugin: true
    }
  ] as const)(
    'records an automatic installation only for a confirmed load: %j',
    async (scenario) => {
      const plugin = {
        installationId: 'optional-installation',
        installationControlVersion: 1,
        packageKey: 'optional-product',
        packageVersion: '1.0',
        packageDigest: 'a'.repeat(64)
      };
      const f = await fixture({}, 'model', true, [
        {
          capability: 'optional.search',
          capabilityVersion: '1',
          operations: ['read'],
          plugin,
          sessionPlugin: {
            installationId: plugin.installationId,
            controlVersion: 1,
            operations: ['read']
          },
          automaticSessionPlugin: true
        }
      ]);
      f.calls.push({
        ...f.calls[0]!,
        id: 'lookup',
        kind: 'tool',
        capabilityId: scenario.capabilityId,
        status: scenario.status,
        result: { toolDiscovery: 'catalog-v2', loadedTools: scenario.loadedTools }
      });
      const rows = await f.project('plugin.applied');
      expect(rows).toHaveLength(scenario.expectPlugin ? 1 : 0);
      if (scenario.expectPlugin)
        expect(rows[0]?.payload).toMatchObject({
          title: '载入插件 optional-product',
          timelineAt: f.calls[1]!.updatedAt.toISOString()
        });
    }
  );
  it.each([
    { instructions: ['historical skill text'] },
    { context: { appliedSkills: [{ skillId: 'other', revisionId: 'revision' }] } },
    { context: { appliedSkills: [{ skillId: 'internal-skill-id', revisionId: 'other' }] } },
    { context: { appliedSkills: [null, 'revision', {}] } }
  ])(
    'does not infer adoption from configuration, old text or mismatched pins: %j',
    async (input) => {
      expect(await (await fixture(input)).project()).toEqual([]);
    }
  );
  it('does not accept a tool argument as skill-adoption evidence', async () => {
    expect(await (await fixture(applied, 'tool')).project()).toEqual([]);
  });
  it('does not put internal identifiers into the title when the display name is unavailable', async () => {
    const items = await (await fixture(applied, 'model', false)).project();
    expect(items[0]?.payload['title']).toBe('载入技能');
  });
});

it('projects the sealed tool display on legacy calls without using model arguments', async () => {
  const display = { provider: 'Skill Creator', operation: 'create' };
  const f = await fixture(
    { toolDisplay: { provider: 'Forged', operation: 'publish' } },
    'tool',
    false,
    [
      {
        capability: 'tool',
        capabilityVersion: '1',
        plugin: null,
        operations: [],
        display
      }
    ]
  );
  const first = await f.project('call.updated');
  expect(first[0]?.payload).toMatchObject({ tool: 'tool', toolDisplay: display });
  expect(await f.project('call.updated')).toEqual(first);
});

it('records the activity a tool declared for itself on each of its calls', async () => {
  const declared = await fixture({}, 'tool', false, [
    {
      capability: 'tool',
      capabilityVersion: '1',
      plugin: null,
      operations: [],
      activity: 'fileWrite'
    }
  ]);
  expect((await declared.project('call.updated'))[0]?.payload).toMatchObject({
    tool: 'tool',
    toolActivity: 'fileWrite'
  });
  // A tool that declared none leaves nothing behind for the host to guess.
  const plain = await fixture({}, 'tool', false, [
    { capability: 'tool', capabilityVersion: '1', plugin: null, operations: [] }
  ]);
  expect((await plain.project('call.updated'))[0]?.payload).not.toHaveProperty('toolActivity');
});
