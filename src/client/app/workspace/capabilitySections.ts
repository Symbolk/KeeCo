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
