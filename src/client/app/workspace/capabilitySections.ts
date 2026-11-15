import { spectrumIcons } from '@keeco/shared/icons/SpectrumIcon';

export const capabilitySections = [
  { key: 'protocols', label: '协议', icon: spectrumIcons.connection },
  { key: 'agents', label: '智能体', icon: spectrumIcons.agent },
  { key: 'plugins', label: '插件', icon: spectrumIcons.plugin },
  { key: 'skills', label: '技能', icon: spectrumIcons.skill },
  { key: 'mcp', label: 'MCP', icon: spectrumIcons.mcp }
] as const;

export type CapabilityCategory = (typeof capabilitySections)[number]['key'];

export function capabilitySection(pathname: string) {
  return capabilitySections.find((section) => pathname === `/market/${section.key}`);
}

export type CatalogCategory = Exclude<CapabilityCategory, 'protocols'>;

export const catalogCopy = {
  plugins: {
    name: '插件',
    title: '插件目录',
    discover: '发现插件',
    settings: '插件设置',
    back: '返回插件目录'
  },
  agents: {
    name: '智能体',
    title: '智能体目录',
    discover: '发现智能体',
    settings: '智能体设置',
    back: '返回智能体目录'
  },
  skills: {
    name: '技能',
    title: '技能目录',
    discover: '发现技能',
    settings: '技能设置',
    back: '返回技能目录'
  },
  mcp: {
    name: 'MCP',
    title: 'MCP 目录',
    discover: '发现 MCP',
    settings: 'MCP 设置',
    back: '返回 MCP 目录'
  }
} as const;
