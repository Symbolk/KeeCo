import { StatusNotice } from '@keeco/components/basic/StatusNotice';
import { interfaceCopy, useInterfaceLanguage } from '@keeco/shared/interfaceCopy';
import { Disclosure } from '@keeco/components/basic/Disclosure';
import { Check, ChevronRight, CirclePause, ListChecks, LoaderCircle } from 'lucide-react';
import { useEffect, useState } from 'react';
import type { CollaborationRunPreparationStageView, CollaborationRunView } from '@keeco/shared/api';
import './CollaborationPlanningPreparation.css';

const stageLabels: Record<CollaborationRunPreparationStageView['stage'] | 'received', string> = {
  received: '已收到任务，正在准备规划',
  capabilities: '检查可用能力',
  runtime: '准备运行环境',
  context: '整理上下文与材料',
  model: '准备模型',
  waiting_model: '等待模型开始输出',
  ready: '准备完成'
};

function duration(start: string, end: string | number): string {
  const elapsed = (typeof end === 'number' ? end : Date.parse(end)) - Date.parse(start);
  return Number.isFinite(elapsed) ? `${(Math.max(0, elapsed) / 1000).toFixed(1)} 秒` : '';
}

export function CollaborationPlanningPreparation({
  run,
  history
}: {
  run: CollaborationRunView;
  history: boolean;
}) {
  const interfaceLanguage = useInterfaceLanguage();
  void interfaceLanguage;
  const observed = run.preparationStages ?? [];
  // A retry reuses the durable run ID. A new capability preflight starts a
  // fresh attempt; the previous attempt's ready/output must not finish it.
  const startIndex = observed.findLastIndex((item) => item.stage === 'capabilities');
  const stages = observed.slice(Math.max(0, startIndex));
  const startedAt = startIndex > 0 ? stages[0]!.createdAt : run.createdAt;
  const ready = stages.find((item) => item.stage === 'ready');
  const firstOutput = run.planningOutputDeltas?.find(
    (item) => item.text.trim() && Date.parse(item.createdAt) >= Date.parse(startedAt)
  );
  const preparing = run.status === 'received' || run.status === 'planning';
  const completed =
    Boolean(ready || firstOutput) ||
    ['queued', 'running', 'waiting_input', 'waiting_approval', 'succeeded'].includes(run.status);
  const active = preparing && !completed && !history;
  const [now, setNow] = useState(() => Date.now());
  const [expanded, setExpanded] = useState<boolean>();
  useEffect(() => {
    if (!active) return;
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [active]);
  const rows = [
    ...(startIndex > 0 ? [] : [{ sequence: 0, stage: 'received' as const, createdAt: startedAt }]),
    ...stages.filter((item) => item.stage !== 'ready')
  ];
  const end = ready?.createdAt ?? firstOutput?.createdAt ?? run.updatedAt;
  const current = rows.at(-1)!;
  const open = expanded ?? !completed;
  const statusLabel = completed ? '准备完成' : active ? '准备中' : '准备已结束';
  const summary = active ? stageLabels[current.stage] : `${rows.length} 个阶段`;
  return (
    <Disclosure
      className={`collaboration-planning-preparation collaboration-think-row is-expandable${active ? ' is-running' : ''}`}
      open={open}
    >
      <Disclosure.Summary
        className="collaboration-event-row"
        aria-label={interfaceCopy('启动准备：{{v0}}', { v0: statusLabel })}
        onClick={(event) => {
          event.preventDefault();
          setExpanded(!open);
        }}
      >
        <span className="collaboration-event-icon" aria-hidden>
          <ListChecks size={17} strokeWidth={1.7} />
        </span>
        <span className="collaboration-event-copy">
          <StatusNotice as="span" tone="info" className="collaboration-think-label" role="status">
            {statusLabel}
          </StatusNotice>
          <span className="collaboration-planning-preparation-summary">
            <span>{summary}</span>
            <time aria-label={interfaceCopy('启动准备总耗时')}>
              {duration(startedAt, active ? now : end)}
            </time>
          </span>
        </span>
        <ChevronRight className="collaboration-event-chevron" size={17} aria-hidden />
      </Disclosure.Summary>
      <ol className="collaboration-think-body" aria-label={interfaceCopy('启动准备阶段')}>
        {rows.map((item) => {
          const next = stages.find((stage) => stage.sequence > item.sequence);
          const done = Boolean(next) || completed;
          const running = !done && active;
          const Icon = done ? Check : running ? LoaderCircle : CirclePause;
          const label = item.stage === 'received' && done ? '接收任务' : stageLabels[item.stage];
          return (
            <li
              key={item.sequence}
              className={running ? 'is-running' : done ? 'is-completed' : 'is-stopped'}
            >
              <Icon size={14} aria-hidden />
              <span className="collaboration-planning-preparation-stage">{label}</span>
              <span className="collaboration-planning-preparation-state">
                {done
                  ? interfaceCopy('已完成')
                  : running
                    ? interfaceCopy('进行中')
                    : interfaceCopy('已停止')}
              </span>
              <time aria-label={interfaceCopy('{{v0}}耗时', { v0: label })}>
                {duration(item.createdAt, next?.createdAt ?? (running ? now : end))}
              </time>
            </li>
          );
        })}
      </ol>
    </Disclosure>
  );
}
