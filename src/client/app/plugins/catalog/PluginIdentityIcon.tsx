import { GithubOutlined } from '@ant-design/icons';
import {
  BookOpen,
  Brain,
  CalendarDays,
  Code2,
  Database,
  FileText,
  GitBranch,
  Globe,
  Mic,
  Monitor,
  Network,
  PenTool,
  Plug,
  Search,
  Terminal,
  Video,
  Workflow,
  type LucideIcon
} from 'lucide-react';
import feishuLogo from '../../../shared/assets/logos/communications/feishu.svg';
import tencentMeetingLogo from '../../../shared/assets/logos/communications/tencent-meeting.png';
import type { PluginDisplayDocument } from './display';
import { isLingjiPlugin } from './pluginCapabilities';
import './PluginIdentityIcon.css';

const identities: Record<string, { icon: LucideIcon; tone: string }> = {
  whiteboard: { icon: PenTool, tone: 'violet' },
  coding: { icon: Code2, tone: 'blue' },
  memory: { icon: Brain, tone: 'amber' },
  speech: { icon: Mic, tone: 'rose' },
  meeting: { icon: Video, tone: 'blue' },
  'meeting-agenda': { icon: CalendarDays, tone: 'amber' },
  'connector-feishu': { icon: CalendarDays, tone: 'blue' },
  'connector-tencent-meeting': { icon: Video, tone: 'blue' },
  'connector-http-request': { icon: Globe, tone: 'teal' },
  'connector-github': { icon: GitBranch, tone: 'neutral' },
  'connector-gitee': { icon: GitBranch, tone: 'rose' },
  office: { icon: FileText, tone: 'blue' },
  knowledge: { icon: BookOpen, tone: 'teal' },
  directory: { icon: Network, tone: 'teal' },
  browser: { icon: Globe, tone: 'blue' },
  computer: { icon: Monitor, tone: 'violet' },
  automation: { icon: Workflow, tone: 'violet' },
  websearch: { icon: Search, tone: 'teal' }
};

/** First-party identity comes from the package, never from an imported display name. */
export function PluginIdentityIcon({ product }: { product: PluginDisplayDocument['product'] }) {
  const identity = isLingjiPlugin({ product })
    ? { icon: Database, tone: 'blue' }
    : product.sourceNamespace === 'bundled'
      ? identities[product.packageKey]
      : undefined;
  const Icon = identity?.icon ?? (product.sourceNamespace === 'agent-plugins' ? Terminal : Plug);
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
        <Icon size={23} strokeWidth={1.7} />
      )}
    </span>
  );
}
