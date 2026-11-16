import { readFile } from 'node:fs/promises';

import { CatalogExecutor, loadCatalog } from './runtime/catalog-executor.mjs';

const catalog = loadCatalog(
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
              description:
                'Optional when this session has one open website tab. Select a resource when several tabs are open.'
            },
            input: tool.inputSchema
          },
          required: tool.inputSchema.required?.length ? ['input'] : [],
          additionalProperties: false
        },
        output: {
          schema: tool.outputSchema,
          render: (_, value) => [{ type: 'text', text: JSON.stringify(value) }]
        },
        execute: ({ input = {} }) =>
          browser.withReadTransport(async (origin, fetchImpl) => {
            const runtime = new CatalogExecutor(catalog, { origin, fetchImpl });
            const response = await runtime.call(tool.name, input);
            return { data: response.data };
          })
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
