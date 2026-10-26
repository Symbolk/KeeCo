import type { RuntimePluginManagementEntry } from '../../composition/control.js';
export const automationManagement = {
  key: 'keeco.automation',
  name: '主动任务',
  version: '0.1.0',
  consequence:
    '停用后停止调度并请求取消正在执行的主动任务；任务和记录保留。恢复后按原计划和变化游标继续。',
  href: '/automations'
} satisfies RuntimePluginManagementEntry;
