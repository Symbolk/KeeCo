import { spectrumIcons } from '@keeco/shared/icons/SpectrumIcon';
import { GithubOutlined } from '@ant-design/icons';
import { Code2, GitBranch, Mic, type LucideIcon } from 'lucide-react';
import feishuLogo from '../../../shared/assets/logos/communications/feishu.svg';
import giteeLogo from '../../../shared/assets/logos/communications/gitee.svg';
import tencentMeetingLogo from '../../../shared/assets/logos/communications/tencent-meeting.png';
import type { SessionPluginProduct } from '@keeco/contracts';
import { useState } from 'react';
import { capabilityMarks } from '@keeco/shared/assets/logos/capabilities';
import { authoringIdentity } from '@keeco/shared/assets/logos/capabilities/authoring';
import { isLingjiDataPlugin } from './pluginProductTags';
import './PluginIdentityIcon.css';

const bundledLogos: Record<string, string | undefined> = {
  feishu: feishuLogo,
  'connector-gitee': giteeLogo,
  'connector-tencent-meeting': tencentMeetingLogo,
  memory: capabilityMarks.memory,
  appweave: capabilityMarks.appweave,
  klein: capabilityMarks.klein
};

const identities: Record<string, { icon: LucideIcon; tone: string }> = {
  whiteboard: { icon: spectrumIcons.whiteboard, tone: 'violet' },
  coding: { icon: Code2, tone: 'blue' },
  memory: { icon: spectrumIcons.memory, tone: 'amber' },
  speech: { icon: Mic, tone: 'rose' },
  meeting: { icon: spectrumIcons.meeting, tone: 'blue' },
  'meeting-agenda': { icon: spectrumIcons.calendar, tone: 'amber' },
  feishu: { icon: spectrumIcons.calendar, tone: 'blue' },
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
export function PluginIdentityIcon({
  product
}: {
  product: Pick<SessionPluginProduct, 'sourceNamespace' | 'packageKey' | 'icon'>;
}) {
  const identity = isLingjiDataPlugin({ product })
    ? { icon: spectrumIcons.database, tone: 'blue' }
    : product.sourceNamespace === 'bundled'
      ? identities[product.packageKey]
      : undefined;
  const Icon =
    identity?.icon ??
    (product.sourceNamespace === 'agent-plugins'
      ? spectrumIcons.application
      : spectrumIcons.plugin);
  const authoring = authoringIdentity(product);
  const image =
    authoring?.mark ||
    product.icon ||
    (product.sourceNamespace === 'bundled' ? bundledLogos[product.packageKey] : undefined);
  const [failed, setFailed] = useState<string>();
  return (
    <span
      className="plugin-identity-icon"
      data-tone={identity?.tone ?? 'neutral'}
      data-authoring={authoring ? true : undefined}
      aria-hidden="true"
    >
      {image && image !== failed ? (
        <img src={image} alt="" referrerPolicy="no-referrer" onError={() => setFailed(image)} />
      ) : product.sourceNamespace === 'bundled' && product.packageKey === 'connector-github' ? (
        <GithubOutlined style={{ fontSize: '1.5em' }} />
      ) : (
        <Icon size={24} strokeWidth={1.7} />
      )}
    </span>
  );
}
