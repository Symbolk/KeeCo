import type { RuntimePluginManagementEntry } from '../../composition/control.js';
export const modelRoutingManagement = {
  key: 'keeco.model-routing',
  name: '自动路由',
  version: '0.1.0',
  consequence: '停用后新调用沿用默认或显式选择的模型；路由设置和记录保留。',
  href: '/settings?section=preferences'
} satisfies RuntimePluginManagementEntry;

export const modelRoutingProjection = {
  key: modelRoutingManagement.key,
  version: modelRoutingManagement.version,
  uiService: 'modelRouting',
  management: modelRoutingManagement
} as const;
