import { spectrumIcons } from '@keeco/shared/icons/SpectrumIcon';
import { AssetIdentifier } from '@keeco/components/basic/AssetIdentifier';
import { interfaceCopy, useInterfaceLanguage } from '@keeco/shared/interfaceCopy';

import { useState, type ReactNode } from 'react';
import './pluginVisual.css';

const categories: Record<string, string> = {
  get runtime() {
    return interfaceCopy('系统能力');
  },
  get model() {
    return interfaceCopy('模型');
  },
  get planner() {
    return interfaceCopy('规划');
  },
  get agent() {
    return interfaceCopy('智能体');
  },
  get tool() {
    return interfaceCopy('工具');
  },
  get skill() {
    return interfaceCopy('技能');
  },
  get memory() {
    return interfaceCopy('记忆');
  },
  get knowledge() {
    return interfaceCopy('知识');
  },
  get workflow() {
    return interfaceCopy('工作流');
  },
  get sandbox() {
    return interfaceCopy('沙箱');
  },
  get artifact() {
    return interfaceCopy('产物');
  },
  get loop() {
    return interfaceCopy('执行循环');
  },
  get orchestrator() {
    return interfaceCopy('任务编排');
  },
  get compaction() {
    return interfaceCopy('上下文整理');
  },
  get contextbudget() {
    return interfaceCopy('上下文预算');
  },
  get evaluation() {
    return interfaceCopy('效果评估');
  },
  get interaction() {
    return interfaceCopy('交互');
  },
  get presentation() {
    return interfaceCopy('内容呈现');
  },
  get channel() {
    return interfaceCopy('沟通渠道');
  },
  get search() {
    return interfaceCopy('搜索');
  },
  get office() {
    return interfaceCopy('办公');
  }
};

const glyphs = {
  runtime: spectrumIcons.workspace,
  model: spectrumIcons.model,
  planner: spectrumIcons.task,
  agent: spectrumIcons.agent,
  tool: spectrumIcons.plugin,
  skill: spectrumIcons.skill,
  memory: spectrumIcons.memory,
  knowledge: spectrumIcons.knowledge,
  workflow: spectrumIcons.workflow,
  sandbox: spectrumIcons.desktop,
  artifact: spectrumIcons.document,
  loop: spectrumIcons.run,
  orchestrator: spectrumIcons.workflow,
  compaction: spectrumIcons.collection,
  contextbudget: spectrumIcons.collection,
  evaluation: spectrumIcons.audit,
  interaction: spectrumIcons.chat,
  presentation: spectrumIcons.whiteboard,
  channel: spectrumIcons.chat,
  search: spectrumIcons.search,
  office: spectrumIcons.office
};

export interface PluginVisualIdentity {
  name: string;
  packageKey?: string;
  id?: string;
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
  return key ? categories[key] : category || interfaceCopy('插件');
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
  useInterfaceLanguage();
  const [failedSource, setFailedSource] = useState('');
  const category = categoryKey(plugin.category);
  const declaredGlyph = plugin.icon?.trim() ?? '';
  const kind =
    [declaredGlyph, category, categoryKey(plugin.contract)].find((value) =>
      Object.hasOwn(glyphs, value)
    ) ?? 'plugin';
  const Icon = glyphs[kind as keyof typeof glyphs] ?? spectrumIcons.plugin;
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
  useInterfaceLanguage();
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
  useInterfaceLanguage();
  return (
    <div className="plugin-identity">
      <PluginAvatar plugin={plugin} />
      <div className="plugin-identity__copy">
        <div className="plugin-identity__heading">
          <strong title={plugin.name}>{plugin.name}</strong>
          {badges}
        </div>
        <AssetIdentifier value={plugin.packageKey || plugin.id} />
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
