import { spectrumIcons } from '@keeco/shared/icons/SpectrumIcon';
import { GithubOutlined } from '@ant-design/icons';
import { Code2, GitBranch, Mic, type LucideIcon } from 'lucide-react';
import feishuLogo from '../../../shared/assets/logos/communications/feishu.svg';
import tencentMeetingLogo from '../../../shared/assets/logos/communications/tencent-meeting.png';
import type { PluginDisplayDocument } from './display';
import { isLingjiPlugin } from './pluginCapabilities';
import './PluginIdentityIcon.css';

const identities: Record<string, { icon: LucideIcon; tone: string }> = {
  whiteboard: { icon: spectrumIcons.whiteboard, tone: 'violet' },
  coding: { icon: Code2, tone: 'blue' },
  memory: { icon: spectrumIcons.memory, tone: 'amber' },
  speech: { icon: Mic, tone: 'rose' },
  meeting: { icon: spectrumIcons.meeting, tone: 'blue' },
  'meeting-agenda': { icon: spectrumIcons.calendar, tone: 'amber' },
  'connector-feishu': { icon: spectrumIcons.calendar, tone: 'blue' },
  'connector-tencent-meeting': { icon: spectrumIcons.meeting, tone: 'blue' },
  'connector-http-request': { icon: spectrumIcons.webpage, tone: 'teal' },
  'connector-github': { icon: GitBranch, tone: 'neutral' },
  'connector-gitee': { icon: GitBranch, tone: 'rose' },
  office: { icon: spectrumIcons.office, tone: 'blue' },
  knowledge: { icon: spectrumIcons.knowledge, tone: 'teal' },
  directory: { icon: spectrumIcons.directory, tone: 'teal' },
  browser: { icon: spectrumIcons.browser, tone: 'blue' },
  computer: { icon: spectrumIcons.computer, tone: 'violet' },
  automation: { icon: spectrumIcons.workflow, tone: 'violet' },
  websearch: { icon: spectrumIcons.search, tone: 'teal' }
};

/** First-party identity comes from the package, never from an imported display name. */
export function PluginIdentityIcon({ product }: { product: PluginDisplayDocument['product'] }) {
  const identity = isLingjiPlugin({ product })
    ? { icon: spectrumIcons.database, tone: 'blue' }
    : product.sourceNamespace === 'bundled'
      ? identities[product.packageKey]
      : undefined;
  const Icon =
    identity?.icon ??
    (product.sourceNamespace === 'agent-plugins'
      ? spectrumIcons.application
      : spectrumIcons.plugin);
  const bundledLogo =
    product.sourceNamespace === 'bundled'
      ? product.packageKey === 'connector-feishu'
        ? feishuLogo
        : product.packageKey === 'connector-tencent-meeting'
          ? tencentMeetingLogo
          : undefined
      : undefined;
  const image = product.icon || bundledLogo;
  return (
    <span
      className="plugin-identity-icon"
      data-tone={identity?.tone ?? 'neutral'}
      aria-hidden="true"
    >
      {image ? (
        <img src={image} alt="" />
      ) : product.sourceNamespace === 'bundled' && product.packageKey === 'connector-github' ? (
        <GithubOutlined style={{ fontSize: '1.5em' }} />
      ) : (
        <Icon size={24} strokeWidth={1.7} />
      )}
    </span>
  );
}
