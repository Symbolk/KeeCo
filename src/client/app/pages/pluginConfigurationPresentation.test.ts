import { describe, expect, it } from 'vitest';
import type { ExecutionPluginCatalogItemView } from '@tlaic/shared/api';
import {
  pluginAvailabilityLabel,
  pluginConfigurationLabel
} from './pluginConfigurationPresentation';

const configured: ExecutionPluginCatalogItemView = {
  id: 'search',
  name: '搜索',
  contract: 'harness.tool.v1',
  category: 'search',
  summary: '',
  providerName: '',
  availability: 'unavailable',
  configurationRequired: true,
  configurationStatus: 'active',
  configurationSource: 'user',
  selectable: false,
  removable: true,
  abilities: [],
  surfaces: []
};

describe('plugin configuration and availability', () => {
  it.each([
    ['invalid', '配置无效'],
    ['disabled', '配置已停用'],
    ['checking', '配置校验中'],
    ['unconfigured', '未配置']
  ] as const)('does not mask %s with the saved personal configuration source', (status, label) => {
    const plugin = { ...configured, configurationStatus: status };
    expect(pluginConfigurationLabel(plugin)).toBe(label);
    expect(pluginAvailabilityLabel(plugin)).toBeNull();
  });

  it.each([
    ['activation_required', '待管理员启用'],
    ['plugin_not_selected', '此能力尚未启用'],
    ['plugin_entrypoint_unavailable', '连接服务暂不可用'],
    ['internal_adapter_failure', '暂不可用']
  ])(
    'explains %s separately from configuration without exposing internal errors',
    (reason, label) => {
      const plugin = { ...configured, statusDetail: reason };
      expect(pluginConfigurationLabel(plugin)).toBe('使用个人配置');
      expect(pluginAvailabilityLabel(plugin)).toBe(label);
    }
  );

  it('does not mark an already attached ready plugin unavailable because it cannot be added again', () => {
    expect(pluginAvailabilityLabel({ ...configured, availability: 'ready' })).toBeNull();
  });
});
