import { localizedAsset, type ExternalAgentAvailability } from '@keeco/contracts';
import type { AgentInputComposerAgent } from '@keeco/components/advanced';
import { externalAgentIcons } from '../../shared/assets/logos/coding-agents';

import { i18n } from '@keeco/shared/i18n';

export function externalAgentDisplay(agent: ExternalAgentAvailability) {
  return localizedAsset(agent, i18n.language || 'zh-CN');
}

export const agentStateLabels: Record<ExternalAgentAvailability['state'], string> = {
  'not-installed': '未安装',
  disabled: '已停用',
  unsupported: '暂不支持',
  'connection-required': '待连接',
  'configuration-required': '待配置',
  'login-required': '待登录',
  'authorization-required': '未启用',
  available: '可委托'
};

/** One presentation for home and session mention pickers. IDs are UI keys only. */
export function externalAgentOptions(
  agents: readonly ExternalAgentAvailability[],
  onUnavailable: (agent: ExternalAgentAvailability) => void
): AgentInputComposerAgent[] {
  return agents.map((agent) => ({
    id: `external:${agent.provider}`,
    name: externalAgentDisplay(agent).name,
    aliases: agent.aliases,
    iconUrl: agent.icon ?? externalAgentIcons[agent.provider],
    tags: [
      ...(agent.installed ? ['本机'] : []),
      agent.available && agent.authentication === 'signed-in'
        ? '已登录'
        : agent.available && agent.authentication === 'configured'
          ? '已配置'
          : agentStateLabels[agent.state]
    ],
    description: externalAgentDisplay(agent).description,
    disabled: !agent.available,
    actionLabel: agent.state === 'authorization-required' ? '启用' : '连接',
    onUnavailable: () => onUnavailable(agent)
  }));
}
