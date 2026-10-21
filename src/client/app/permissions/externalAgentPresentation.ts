import type { ExternalAgentAvailability } from '@keeco/contracts';
import type { AgentInputComposerAgent } from '@keeco/components/advanced';
import { externalAgentIcons } from '../../shared/assets/logos/coding-agents';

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
    badge: agent.installed ? '本地扫描' : '未安装',
    description: agent.installed ? agent.message : '',
    disabled: !agent.available,
    ...(agent.installed
      ? { actionLabel: '查看原因', onUnavailable: () => onUnavailable(agent) }
      : {})
  }));
}
