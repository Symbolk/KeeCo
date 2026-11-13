import { spectrumIcons } from '@keeco/shared/icons/SpectrumIcon';
import type { AppDefinition } from '@keeco/contracts';

/** Protocol support is informational; other categories are shared-catalog facets. */
export const capabilitySections = [
  {
    key: 'protocols',
    label: '协议',
    icon: spectrumIcons.connection,
    description: 'KeeCo 支持的工具连接、智能体协作与界面协议。',
    driver: null
  },
  {
    key: 'agents',
    label: '智能体',
    icon: spectrumIcons.agent,
    description: '管理本机与应用提供的智能体，在会话中协作完成任务。',
    driver: 'agent-adapter'
  },
  {
    key: 'plugins',
    label: '插件',
    icon: spectrumIcons.plugin,
    description: '发现和管理扩展功能，查看插件提供的能力与使用条件。',
    driver: 'plugin'
  },
  {
    key: 'skills',
    label: '技能',
    icon: spectrumIcons.skill,
    description: '查找可复用的任务方法，查看提供技能的应用与扩展。',
    driver: 'skill'
  },
  {
    key: 'mcp',
    label: 'MCP',
    icon: spectrumIcons.mcp,
    description: '接入 MCP 服务，管理连接并授权工具调用。',
    driver: 'mcp'
  },
  {
    key: 'applications',
    label: '应用',
    icon: spectrumIcons.application,
    description: '浏览完整应用目录，管理安装、连接与可用功能。',
    driver: null
  }
] as const;

export type CapabilitySection = (typeof capabilitySections)[number];

export function capabilitySection(pathname: string): CapabilitySection {
  return (
    capabilitySections.find((section) => pathname === `/market/${section.key}`) ??
    capabilitySections[5]
  );
}

export function matchesCapabilitySection(definition: AppDefinition, section: CapabilitySection) {
  return (
    section.driver === null ||
    (section.key === 'plugins' && definition.origin?.format === 'agent-plugins') ||
    definition.components.some((item) => item.driver === section.driver)
  );
}
