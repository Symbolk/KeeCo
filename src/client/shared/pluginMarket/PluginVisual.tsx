import {
  BadgeCheck,
  BookOpen,
  Bot,
  Box,
  Brain,
  Compass,
  FileText,
  GitBranch,
  Layers,
  MessageCircle,
  PanelTop,
  Plug,
  RotateCcw,
  Search,
  Sparkles,
  Workflow,
  Wrench,
  Zap
} from 'lucide-react';
import { useState, type ReactNode } from 'react';
import './pluginVisual.css';

const categories: Record<string, string> = {
  runtime: '系统能力',
  model: '模型',
  planner: '规划',
  agent: '智能体',
  tool: '工具',
  skill: '技能',
  memory: '记忆',
  knowledge: '知识',
  workflow: '工作流',
  sandbox: '沙箱',
  artifact: '产物',
  loop: '执行循环',
  orchestrator: '任务编排',
  compaction: '上下文整理',
  contextbudget: '上下文预算',
  evaluation: '效果评估',
  interaction: '交互',
  presentation: '内容呈现',
  channel: '沟通渠道',
  search: '搜索',
  office: '办公'
};

const glyphs = {
  runtime: Layers,
  model: Sparkles,
  planner: Compass,
  agent: Bot,
  tool: Wrench,
  skill: Zap,
  memory: Brain,
  knowledge: BookOpen,
  workflow: Workflow,
  sandbox: Box,
  artifact: FileText,
  loop: RotateCcw,
  orchestrator: GitBranch,
  compaction: Layers,
  contextbudget: Layers,
  evaluation: BadgeCheck,
  interaction: MessageCircle,
  presentation: PanelTop,
  channel: MessageCircle,
  search: Search,
  office: FileText
};

export interface PluginVisualIdentity {
  name: string;
  category?: string;
  contract?: string;
  icon?: string;
}

function categoryKey(value = '') {
  const normalized = value.trim();
  return /^harness\.([a-z][a-z0-9_-]*)\.v[1-9][0-9]*$/.exec(normalized)?.[1] ?? normalized;
}

export function pluginCategoryName(category = '', contract = '') {
  const key = [categoryKey(category), categoryKey(contract)].find((value) =>
    Object.hasOwn(categories, value)
  );
  return key ? categories[key] : category || '插件';
}

export function PluginAvatar({
  plugin,
  size = 20,
  className = ''
}: {
  plugin: PluginVisualIdentity;
  size?: number;
  className?: string;
}) {
  const [failedSource, setFailedSource] = useState('');
  const category = categoryKey(plugin.category);
  const declaredGlyph = plugin.icon?.trim() ?? '';
  const kind =
    [declaredGlyph, category, categoryKey(plugin.contract)].find((value) =>
      Object.hasOwn(glyphs, value)
    ) ?? 'plugin';
  const Icon = glyphs[kind as keyof typeof glyphs] ?? Plug;
  const source = /^(https?:\/\/|\/(?!\/))/.test(declaredGlyph) ? declaredGlyph : '';
  return (
    <span className={`plugin-avatar ${className}`} data-kind={kind} aria-hidden="true">
      {source && failedSource !== source ? (
        <img
          src={source}
          alt=""
          loading="lazy"
          referrerPolicy="no-referrer"
          onError={() => setFailedSource(source)}
        />
      ) : (
        <Icon size={size} strokeWidth={1.7} />
      )}
    </span>
  );
}

export function PluginStatus({
  children,
  tone = 'neutral'
}: {
  children: ReactNode;
  tone?: 'neutral' | 'selected' | 'success' | 'warning' | 'danger';
}) {
  return <span className={`plugin-status is-${tone}`}>{children}</span>;
}

export function PluginIdentity({
  plugin,
  summary,
  metadata,
  badges
}: {
  plugin: PluginVisualIdentity;
  summary?: string;
  metadata?: ReactNode;
  badges?: ReactNode;
}) {
  return (
    <div className="plugin-identity">
      <PluginAvatar plugin={plugin} />
      <div className="plugin-identity__copy">
        <div className="plugin-identity__heading">
          <strong title={plugin.name}>{plugin.name}</strong>
          {badges}
        </div>
        {summary ? (
          <p className="plugin-identity__summary" title={summary}>
            {summary}
          </p>
        ) : null}
        {metadata ? <div className="plugin-identity__metadata">{metadata}</div> : null}
      </div>
    </div>
  );
}
