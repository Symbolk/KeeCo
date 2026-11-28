export const modelRoutingSummary = '按已保存的策略为符合条件的新任务选择模型。';
export const modelRoutingManagement = {
  key: 'keeco.model-routing',
  name: 'KeeCo 模型路由',
  version: '0.1.0',
  consequence: '停用后，新任务使用默认或显式指定的模型。路由设置和记录会保留。',
  href: '/market/plugins?plugin=%40keeco%2Fplugins%2Fmodel-routing'
} as const;

export const modelRoutingProjection = {
  key: modelRoutingManagement.key,
  version: modelRoutingManagement.version,
  uiService: 'modelRouting'
} as const;
