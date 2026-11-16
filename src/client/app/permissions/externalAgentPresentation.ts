import type { ExternalAgentAvailability } from '@keeco/contracts';
import type { AgentInputComposerAgent } from '@keeco/components/advanced';
import { externalAgentIcons } from '../../shared/assets/logos/coding-agents';

export const agentDescriptions: Record<ExternalAgentAvailability['provider'], string> = {
  codex: '编写代码、修复问题与运行测试',
  'claude-code': '理解代码库、开发功能与排查问题',
  opencode: '编写代码、修改项目与运行命令',
  cursor: '理解项目、编写代码与继续已有任务',
  'kimi-work': '查看本机 Kimi Work 项目与会话',
  zcode: '辅助编码、项目开发与问题排查',
  workbuddy: '处理文件、整理资料与协助办公',
  'deepseek-harness': '编写代码、执行任务与验证结果',
  openclaw: '处理日常任务与自动化工作',
  'hermes-agent': '检索资料、使用工具与执行任务'
};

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
    name: agent.name,
    aliases: agent.aliases,
    iconUrl: externalAgentIcons[agent.provider],
    tags: [
      ...(agent.installed ? ['本机'] : []),
      agent.available && agent.authentication === 'signed-in'
        ? '已登录'
        : agent.available && agent.authentication === 'configured'
          ? '已配置'
          : agentStateLabels[agent.state]
    ],
    description: agentDescriptions[agent.provider],
    disabled: !agent.available,
    actionLabel: agent.state === 'authorization-required' ? '启用' : '连接',
    onUnavailable: () => onUnavailable(agent)
  }));
}
