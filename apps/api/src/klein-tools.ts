import { z } from 'zod';
import { producerTools, type ProducerToolOptions } from './producer-tools.js';

const operations = {
  'klein.inspect': { title: '检查项目源码', capabilities: ['projects.source'] },
  'klein.compile': {
    title: '编译项目',
    capabilities: ['projects.source', 'ids.allocate', 'plugins.validate']
  },
  'klein.trial': {
    title: '试跑网页产物',
    capabilities: ['projects.source', 'plugins.trial']
  },
  'klein.install': {
    title: '安装编译产物',
    capabilities: ['projects.source', 'plugins.validate', 'plugins.install']
  }
};

export function kleinTools(options: ProducerToolOptions) {
  const file = options.bundle.supply.files.find((file) => file.path === 'contracts/catalog.json');
  if (!file) throw Error('klein_tool_catalog_missing');
  const catalog = JSON.parse(new TextDecoder().decode(file.content)) as {
    tools: {
      name: keyof typeof operations;
      description: string;
      inputSchema: Parameters<typeof z.fromJSONSchema>[0];
    }[];
  };
  return producerTools(
    'klein',
    options,
    'engine/klein-adapter.mjs',
    catalog.tools.map(({ name, description, inputSchema }) => ({
      id: name,
      description,
      schema: z.fromJSONSchema(inputSchema) as z.ZodObject,
      sideEffect: name === 'klein.inspect' ? 'none' : 'external-unknown',
      display: { provider: 'Klein', operation: operations[name].title },
      resources: 'host',
      readOnlyBrowser: (args) => name !== 'klein.trial' || args.action === 'web_inspect',
      capabilities: operations[name].capabilities
    }))
  );
}
