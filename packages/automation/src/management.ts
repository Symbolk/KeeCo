export const automationManagement = {
  key: 'keeco.automation',
  name: '自动化任务',
  version: '0.1.0',
  consequence:
    '停用后停止调度并请求取消正在执行的主动任务；任务和记录保留。恢复后按原计划和变化游标继续。',
  href: '/automations'
} as const;

export const automationProjection = {
  key: automationManagement.key,
  version: automationManagement.version,
  uiService: 'automation',
  management: automationManagement
} as const;
