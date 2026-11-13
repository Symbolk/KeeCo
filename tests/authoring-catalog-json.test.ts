import { expect, it } from 'vitest';
import { newEntityId } from '@keeco/ids';
import { CreatorRegistry } from '@keeco/creator-runtime';
import { skillCreatorContribution } from '@keeco/skill-creator';
import { creatorMcpTools } from '../packages/plugins/src/builtin/authoring/creator.js';
import { createAuthoringInteractionExecution } from '../packages/execution-plane/src/authoring-interaction.js';
import { combineAuthoringExecutions } from '../packages/execution-plane/src/authoring-execution.js';
import { isJsonValue } from '../packages/harness/src/runtime/values.js';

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
