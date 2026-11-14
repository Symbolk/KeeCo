import { readFile } from 'node:fs/promises';

const catalog = JSON.parse(
  await readFile(new URL('./contracts/catalog.json', import.meta.url), 'utf8')
);
const guide = await readFile(
  new URL('./skills/use-compiled-plugin/SKILL.md', import.meta.url),
  'utf8'
);

export default {
  name: 'site-read-tools',
  inject: ['tools', 'sessionBrowser'],
  apply(ctx) {
    const browser = ctx.get('sessionBrowser');
    for (const tool of catalog.tools) {
      ctx.tools.register({
        name: tool.name,
        description: tool.description,
        sideEffect: 'none',
        parameters: {
          type: 'object',
          properties: {
            resourceId: {
              type: 'string',
              description: 'Existing browser resource in this session.'
            },
            input: tool.inputSchema
          },
          required: ['resourceId', 'input'],
          additionalProperties: false
        },
        output: {
          schema: tool.outputSchema,
          render: (_, value) => [{ type: 'text', text: JSON.stringify(value) }]
        },
        execute: () => browser.read()
      });
    }
  },
  session: {
    plugin: {
      name: 'compiled-site-guide',
      inject: ['systemPrompt'],
      apply(ctx) {
        ctx.systemPrompt.section({
          name: 'compiled-site:' + catalog.tools[0].name,
          order: ctx.systemPrompt.getSectionOrder('MCP_SERVERS'),
          interpolate: false,
          text: guide
        });
      }
    }
  }
};
