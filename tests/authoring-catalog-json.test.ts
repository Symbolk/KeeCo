import { expect, it, vi } from 'vitest';
import { newEntityId } from '@keeco/ids';
import { CreatorRegistry } from '@keeco/creator-runtime';
import { skillCreatorContribution } from '@keeco/skill-creator';
import { creatorMcpTools } from '../packages/plugins/src/modules/authoring/creator.js';
import { createAuthoringInteractionExecution } from '../packages/execution-plane/src/authoring-interaction.js';
import { combineAuthoringExecutions } from '../packages/execution-plane/src/authoring-execution.js';
import { isJsonValue } from '../packages/harness/src/runtime/values.js';
import { createPersonalCreatorServices } from '../packages/execution-plane/src/creator-platform.js';
import { agentCreatorContribution } from '@keeco/agent-creator';

it.each(['skill-creator', 'agent-creator'])(
  'declares the concrete %s draft fields on create and revise',
  (command) => {
    const registry = new CreatorRegistry();
    registry.register(skillCreatorContribution());
    registry.register(agentCreatorContribution());
    const tools = creatorMcpTools(
      {
        registry,
        service: () => {
          throw new Error('schema_must_not_create_artifact');
        },
        catalog: async () => ({})
      },
      command
    );
    for (const operation of ['create', 'revise']) {
      const tool = tools.find((entry) => entry.name.endsWith(`_${operation}`))!;
      const schema = JSON.parse(JSON.stringify(tool.schema.toJSONSchema()));
      const input = schema.properties.input;
      expect(input.additionalProperties).toBe(false);
      expect(input.required).toEqual(
        expect.arrayContaining(['name', 'description', 'instruction', 'examples'])
      );
      expect(input.properties.examples.items.required).toEqual(['input', 'expectation']);
      const draft = {
        name: '会议纪要核对',
        description: '仅依据原文',
        instruction: '缺失信息标注未说明。',
        examples: [{ input: '下周安排未定。', expectation: '列入待确认问题。' }]
      };
      const envelope =
        operation === 'create'
          ? { requestKey: 'schema-check' }
          : { jobId: newEntityId(), expectedVersion: 1 };
      expect(tool.schema.safeParse({ ...envelope, input: draft }).success).toBe(true);
      expect(
        tool.schema.safeParse({
          ...envelope,
          input: { ...draft, instruction: undefined, instructions: '猜测字段' }
        }).success
      ).toBe(false);
      expect(
        tool.schema.safeParse({
          ...envelope,
          input: { ...draft, examples: [{ input: '原文', output: '猜测字段' }] }
        }).success
      ).toBe(false);
    }
  }
);

it.each(['skill-creator', 'agent-creator'])(
  'delivers %s resources without optional localization through the native JSON boundary',
  async (command) => {
    const actor = { tenantId: newEntityId(), userId: newEntityId(), sessionId: newEntityId() };
    const registry = new CreatorRegistry();
    registry.register(skillCreatorContribution());
    registry.register(agentCreatorContribution());
    const agent = { id: newEntityId(), name: '工单归类', createdBy: actor.userId };
    const skill = {
      id: newEntityId(),
      name: '会议纪要核对',
      description: '只使用原文证据',
      createdBy: actor.userId,
      status: 'active',
      latestRevisionId: newEntityId()
    };
    const modelCall = vi.fn();
    const host = createPersonalCreatorServices({
      registry,
      modelCall,
      models: { listModels: async () => [] } as never,
      modelPolicy: {} as never,
      storage: {
        canAuthor: async () => true,
        sessions: {
          getSession: async () => ({
            ownerType: 'human',
            ownerId: actor.userId,
            lifecycle: 'open'
          }),
          listMemberships: async () => [
            { principalType: 'human', principalId: actor.userId, role: 'owner', status: 'active' }
          ]
        },
        agents: {
          listAgents: async () => [agent],
          getAgent: async () => agent,
          getDraft: async () => ({ version: 3, spec: { instruction: '保留证据' } })
        },
        models: {},
        skills: {},
        jobs: {},
        tests: {}
      } as never,
      skills: {
        listSkills: async () => [skill],
        getRevision: async () => ({ manifest: {} }),
        getDraft: async () => null,
        readInstruction: async () => ({ text: '不编造负责人和日期。' })
      } as never
    });
    const tool = creatorMcpTools(
      { registry, service: () => host.service, catalog: host.catalog },
      command
    ).find((tool) => tool.name.endsWith('_catalog'))!;
    const result = await tool.run(actor, {});
    expect(isJsonValue(result)).toBe(true);
    expect(result).toMatchObject({
      resources: {
        defaultModelId: null,
        agents: [{ id: agent.id, expectedDraftVersion: 3 }],
        skills: [
          { id: skill.id, revisionId: skill.latestRevisionId, instruction: '不编造负责人和日期。' }
        ]
      }
    });
    expect(modelCall).not.toHaveBeenCalled();
  }
);

it('delivers browser schemas through the native JSON boundary without retired compiler tools', async () => {
  const registry = new CreatorRegistry();
  registry.register(skillCreatorContribution());
  const port = createAuthoringInteractionExecution({
    family: 'browser',
    ready: async () => true,
    authorize: async () => {},
    open: async () => {
      throw new Error('catalog_must_not_open_browser');
    }
  });
  const actor = { tenantId: newEntityId(), userId: newEntityId(), sessionId: newEntityId() };
  const execution = combineAuthoringExecutions([port]);
  const tools = creatorMcpTools(
    {
      registry,
      service: () => {
        throw new Error('catalog_must_not_create_artifact');
      },
      catalog: async () => ({ execution: await execution.catalog(actor) })
    },
    'skill-creator'
  );
  const result = await tools.find((tool) => tool.name === 'skill_creator_catalog')!.run(actor, {});
  expect(isJsonValue(result)).toBe(true);
  const wire = JSON.parse(JSON.stringify(result));
  expect(registry.match('/business-system retired')).toBeNull();
  expect(
    wire.resources.execution.tools.some((tool: { id: string }) =>
      tool.id.startsWith('business_web_')
    )
  ).toBe(false);
  const schema = wire.resources.execution.tools.find(
    (tool: { id: string }) => tool.id === 'browser.open'
  ).inputSchema;
  expect(schema.additionalProperties).toBe(false);
  expect(schema.properties.url).toBeDefined();
});
