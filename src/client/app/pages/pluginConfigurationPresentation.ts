import type { ExecutionPluginCatalogItemView } from '@tlaic/shared/api';

export function pluginSupportsConfiguration(plugin: ExecutionPluginCatalogItemView) {
  return plugin.configurationRequired || plugin.configurationStatus !== 'not_required';
}

export function pluginConfigurationLabel(plugin: ExecutionPluginCatalogItemView) {
  const attentionLabel = {
    unconfigured: '未配置',
    checking: '配置校验中',
    invalid: '配置无效',
    disabled: '配置已停用',
    active: null,
    configured: null,
    not_required: null
  }[plugin.configurationStatus];
  if (attentionLabel) return attentionLabel;
  switch (plugin.configurationSource) {
    case 'tenant':
      return '使用租户配置';
    case 'user':
      return '使用个人配置';
    case 'mixed':
      return '混合配置';
    default:
      break;
  }
  return null;
}

export function pluginConfigurationNeedsAttention(plugin: ExecutionPluginCatalogItemView) {
  return ['unconfigured', 'checking', 'invalid', 'disabled'].includes(plugin.configurationStatus);
}

export function pluginAvailabilityLabel(plugin: ExecutionPluginCatalogItemView) {
  if (plugin.availability === 'ready') return null;
  if (plugin.statusDetail === 'activation_revoked') return '已停用';
  if (pluginConfigurationNeedsAttention(plugin)) return null;
  const reasons: Record<string, string> = {
    activation_required: '待管理员启用',
    plugin_not_selected: '此能力尚未启用',
    plugin_entrypoint_unavailable: '连接服务暂不可用',
    plugin_runtime_not_configured: '运行服务未接入',
    plugin_unconfigured: '配置尚未生效'
  };
  return reasons[plugin.statusDetail ?? ''] || '暂不可用';
}
