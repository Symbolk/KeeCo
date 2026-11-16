import { Terminal } from 'lucide-react';
import { GithubOutlined } from '@ant-design/icons';
import { SpectrumIcon, type SpectrumIconName } from '@keeco/shared/icons/SpectrumIcon';
import { capabilityMarks } from '@keeco/shared/assets/logos/capabilities';
import feishu from '@keeco/shared/assets/logos/communications/feishu.svg';
import gitee from '@keeco/shared/assets/logos/communications/gitee.svg';
import tencentMeeting from '@keeco/shared/assets/logos/communications/tencent-meeting.png';
import type { PluginPackage as Package } from './pluginLibraryPresentation';
const serviceLogos: Record<string, string> = {
  feishu,
  gitee,
  'tencent-meeting': tencentMeeting
};
const pluginMarks: Record<string, SpectrumIconName> = {
  'enterprise-link': 'directory',
  'device-link': 'desktop',
  calendar: 'calendar',
  agenda: 'meeting-notes',
  files: 'folder',
  documents: 'office',
  data: 'database',
  directory: 'directory',
  computer: 'computer-control',
  'http-service': 'webpage',
  meeting: 'meeting',
  projects: 'project',
  sessions: 'chat',
  notifications: 'notification',
  whiteboard: 'whiteboard',
  todos: 'task',
  skills: 'skill',
  plugin: 'plugin',
  mcp: 'mcp',
  application: 'agent-package',
  acp: 'acp',
  agent: 'agent',
  knowledge: 'knowledge',
  memory: 'memory',
  office: 'office',
  browser: 'browser',
  automation: 'calendar'
};

export function PluginMark({ pkg }: { pkg: Package }) {
  const key = pkg.resource
    ? pkg.resource.item.kind === 'agent'
      ? 'agent'
      : 'skills'
    : (pkg.command ?? pkg.hostKey ?? pkg.builtin ?? '');
  if (key === 'github')
    return <GithubOutlined className="capability-mark github-mark" aria-hidden />;
  const image = serviceLogos[key] ?? capabilityMarks[key];
  const artwork = pluginMarks[key];
  if (!artwork && image)
    return <img className="capability-mark" src={image} width={32} height={32} alt="" />;
  if (pkg.command) return <Terminal className="capability-mark" aria-hidden />;
  return (
    <SpectrumIcon name={artwork ?? 'plugin'} fitArtwork className="capability-mark" size={32} />
  );
}
