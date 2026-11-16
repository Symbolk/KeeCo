import { readFile } from 'node:fs/promises';
import { loadUiGraph } from './runtime/ui-graph.mjs';

const graph = loadUiGraph(
  await readFile(new URL('./contracts/catalog.json', import.meta.url), 'utf8')
);
const guide = await readFile(
  new URL('./skills/use-compiled-plugin/SKILL.md', import.meta.url),
  'utf8'
);
const text = { type: 'string', minLength: 1, maxLength: 128 };
const operations = [
  ['web_inspect', '读取已登录网页当前可见的菜单、查询框、表头和表格行。', {}],
  ['web_menu', '按当前网页上可见的精确菜单名称展开菜单或进入页面。', { menu: text }],
  [
    'web_search',
    '在当前页面填写可见查询框，点击搜索，读取实际显示的结果。field 为 web_inspect 返回的字段名，button 为搜索按钮文字。',
    { field: text, value: { type: 'string', maxLength: 512 }, button: text }
  ]
];

export default {
  name: 'compiled-web-tools',
  inject: ['tools', 'sessionBrowser'],
  apply(ctx) {
    const browser = ctx.get('sessionBrowser');
    for (const [name, description, properties] of operations) {
      ctx.tools.register({
        name,
        description,
        sideEffect: name === 'web_inspect' ? 'none' : 'idempotent',
        parameters: {
          type: 'object',
          properties: { ...properties, resourceId: { type: 'string' } },
          required: Object.keys(properties),
          additionalProperties: false
        },
        output: {
          schema: { type: 'object' },
          render: (_, value) => [{ type: 'text', text: JSON.stringify(value) }]
        },
        async execute(args) {
          if (name === 'web_search') {
            const fields = graph.raw.elements.filter(
              (el) => el.kind === 'input' && el.semantic_name === args.field
            );
            if (
              !fields.some((field) =>
                graph.raw.elements.some(
                  (el) =>
                    el.page_id === field.page_id &&
                    el.kind === 'button' &&
                    el.semantic_name === args.button
                )
              )
            )
              return {
                status: 'needs_input',
                message:
                  '未执行搜索。请先调用 web_inspect，逐字使用 fields 中的字段名和 buttons 中的搜索按钮。'
              };
          }
          return browser.callPageMcp();
        }
      });
    }
  },
  session: {
    plugin: {
      name: 'compiled-web-guide',
      inject: ['systemPrompt'],
      apply(ctx) {
        ctx.systemPrompt.section({
          name: 'compiled-web-guide',
          order: ctx.systemPrompt.getSectionOrder('MCP_SERVERS'),
          interpolate: false,
          text: guide
        });
      }
    }
  }
};
