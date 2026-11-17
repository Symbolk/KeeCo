import { readFile } from 'node:fs/promises';
const guide = await readFile(
  new URL('./skills/use-compiled-plugin/SKILL.md', import.meta.url),
  'utf8'
);
export default {
  name: 'compiled-plane-workflow',
  inject: ['tools', 'sessionBrowser'],
  apply(ctx) {
    const browser = ctx.get('sessionBrowser');
    ctx.tools.register({
      name: 'plane_workflow',
      description: guide,
      sideEffect: 'external-unknown',
      parameters: {
        type: 'object',
        properties: {
          stage: { type: 'string', enum: ['project', 'issue', 'cycle', 'resume'] },
          query: { type: 'string', maxLength: 10000 },
          fields: {
            type: 'object',
            description:
              'Only fields explicitly supplied for this stage. Project: name, identifier, description. Issue: name, description. Cycle: name, description, start_date, end_date. To hand over an empty form pass {}.',
            properties: {
              name: { type: 'string' },
              identifier: { type: 'string' },
              description: { type: 'string' },
              start_date: { type: 'string' },
              end_date: { type: 'string' }
            },
            additionalProperties: false
          },
          manual: { type: 'boolean' },
          resourceId: { type: 'string' }
        },
        required: ['stage'],
        additionalProperties: false
      },
      output: {
        schema: { type: 'object' },
        render: (_, value) => [{ type: 'text', text: JSON.stringify(value) }]
      },
      execute: () => browser.runPlaneWorkflow()
    });
  },
  session: {
    plugin: {
      name: 'plane-workflow-guide',
      inject: ['systemPrompt'],
      apply(ctx) {
        ctx.systemPrompt.section({
          name: 'plane-workflow-guide',
          order: ctx.systemPrompt.getSectionOrder('MCP_SERVERS'),
          interpolate: false,
          text: guide
        });
      }
    }
  }
};
