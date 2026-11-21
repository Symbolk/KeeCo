import { interfaceCopy, useInterfaceLanguage } from '@keeco/shared/interfaceCopy';
import { spectrumIcons } from '@keeco/shared/icons/SpectrumIcon';
import { Disclosure } from '@keeco/components/basic/Disclosure';
import {
  Boxes,
  BrainCircuit,
  Check,
  ChevronRight,
  CircleAlert,
  Database,
  LoaderCircle,
  Workflow,
  Wrench
} from 'lucide-react';
import type { AgentProcessKind, AgentProcessStep } from './AgentWorkspaceContext';

export interface AgentWorkProcessProps {
  steps: AgentProcessStep[];
  active?: boolean;
}

const STEP_FALLBACK: Record<AgentProcessKind, string> = {
  reasoning: '已梳理问题重点和回答方式',
  memory: '已参考与当前问题相关的内容',
  skill_call: '已完成适合当前任务的处理',
  tool_call: '已完成回答所需的信息处理',
  plugin_call: '已完成回答所需的信息处理',
  workflow_call: '已完成关联工作',
  artifact_call: '已在隔离环境中启动智能体服务'
};

const STEP_KIND_ICON: Record<AgentProcessKind, typeof BrainCircuit> = {
  reasoning: BrainCircuit,
  memory: Database,
  skill_call: spectrumIcons.skill,
  tool_call: Wrench,
  plugin_call: spectrumIcons.plugin,
  workflow_call: Workflow,
  artifact_call: Boxes
};

function completedSummary(steps: AgentProcessStep[]) {
  const titles = steps
    .map((step) => step.title.trim().replace(/^正在/u, ''))
    .filter((title, index, items) => title && items.indexOf(title) === index);
  if (titles.length === 0) return '已理解并完成回答';
  const visible = titles.slice(0, 3).join('、');
  return titles.length > 3 ? `已完成：${visible}等` : `已完成：${visible}`;
}

function activeTitle(steps: AgentProcessStep[]) {
  const current = [...steps].reverse().find((step) => step.status === 'running') ?? steps.at(-1);
  const title = current?.title.trim() || '处理你的问题';
  return title.startsWith('正在') ? title : `正在${title}`;
}

function durationLabel(durationMs: number | undefined) {
  if (typeof durationMs !== 'number' || !Number.isFinite(durationMs) || durationMs < 0) {
    return null;
  }
  if (durationMs < 1000) return `${Math.max(1, Math.round(durationMs))} 毫秒`;
  return `${(durationMs / 1000).toFixed(durationMs < 10_000 ? 1 : 0)} 秒`;
}

function StepStatus({ status }: { status: AgentProcessStep['status'] }) {
  const interfaceLanguage = useInterfaceLanguage();
  void interfaceLanguage;
  if (status === 'failed') return <CircleAlert aria-hidden size={14} />;
  if (status === 'running') return <LoaderCircle aria-hidden size={14} />;
  return <Check aria-hidden size={14} />;
}

function StepKindIcon({ kind }: { kind: AgentProcessKind }) {
  const interfaceLanguage = useInterfaceLanguage();
  void interfaceLanguage;
  const Icon = STEP_KIND_ICON[kind];
  return <Icon aria-hidden size={15} />;
}

function statusLabel(status: AgentProcessStep['status']) {
  if (status === 'failed') return '未完成';
  if (status === 'running') return '进行中';
  return '已完成';
}

export function AgentWorkProcess({ steps, active = false }: AgentWorkProcessProps) {
  const interfaceLanguage = useInterfaceLanguage();
  void interfaceLanguage;
  const visibleSteps = steps.filter((step) => step.title.trim());
  if (visibleSteps.length === 0) return null;

  const failed = visibleSteps.some((step) => step.status === 'failed');

  return (
    <Disclosure
      aria-label={interfaceCopy('本次工作过程')}
      className={`agent-work-process${active ? ' agent-work-process-active' : ''}`}
      open={active || undefined}
    >
      <Disclosure.Summary aria-live={active ? 'polite' : undefined}>
        <span
          aria-hidden
          className={`agent-work-summary-status agent-work-summary-status-${
            failed ? 'failed' : active ? 'active' : 'done'
          }`}
        >
          <StepStatus status={failed ? 'failed' : active ? 'running' : 'done'} />
        </span>
        <span className="agent-work-summary-copy">
          <strong>{active ? activeTitle(visibleSteps) : interfaceCopy('本次工作')}</strong>
          {!active ? <small>{completedSummary(visibleSteps)}</small> : null}
        </span>
        <ChevronRight aria-hidden className="agent-work-summary-chevron" size={15} />
      </Disclosure.Summary>

      <ol className="agent-work-step-list">
        {visibleSteps.map((step) => {
          const duration = durationLabel(step.durationMs);
          const detail = step.detail?.trim() || STEP_FALLBACK[step.kind];
          return (
            <li
              className={`agent-work-step agent-work-step-${step.status ?? 'done'}`}
              key={step.id}
            >
              <span aria-hidden className="agent-work-step-kind">
                <StepKindIcon kind={step.kind} />
              </span>
              <span className="agent-work-step-copy">
                <strong className="agent-work-step-title">{step.title}</strong>
                <span aria-hidden className="agent-work-step-separator">
                  ·
                </span>
                <span className="agent-work-step-detail">{detail}</span>
              </span>
              <span
                aria-label={`${step.title}${statusLabel(step.status)}`}
                className="agent-work-step-meta"
              >
                {duration ? <small>{duration}</small> : null}
                <StepStatus status={step.status} />
              </span>
            </li>
          );
        })}
      </ol>
    </Disclosure>
  );
}
