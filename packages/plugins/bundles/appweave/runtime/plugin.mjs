import { readFile } from 'node:fs/promises';

const read = (path) => readFile(new URL(path, import.meta.url), 'utf8');
const { id, tools } = JSON.parse(await read('./contracts/operations.json'));
const guide = await read('./skills/' + id + '/SKILL.md');

export default {
  name: 'appweave-site-operations',
  inject: tools.length ? ['tools', 'appweaveRuntime'] : [],
  apply(ctx) {
    for (const tool of tools) {
      ctx.tools.register({
        name: tool.name,
        description: tool.description,
        parameters: tool.inputSchema,
        sideEffect: tool.annotations.readOnlyHint ? 'none' : 'external-unknown',
        output: {
          schema: { type: 'object' },
          render: (_, result) => [{ type: 'text', text: JSON.stringify(result) }]
        },
        execute: () => ctx.get('appweaveRuntime').run()
      });
    }
  },
  session: {
    plugin: {
      name: 'appweave-site-guide',
      inject: ['systemPrompt'],
      apply(ctx) {
        ctx.systemPrompt.section({
          name: 'appweave:' + id,
          order: ctx.systemPrompt.getSectionOrder('MCP_SERVERS'),
          interpolate: false,
          text: guide
        });
      }
    }
  }
};
