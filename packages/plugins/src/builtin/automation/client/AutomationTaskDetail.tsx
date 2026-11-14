import { interfaceCopy, useInterfaceLanguage } from '@keeco/shared/interfaceCopy';
import { Button, Modal, Tag, Typography } from '@keeco/components/basic';
import { QueryState } from '@keeco/components/basic';
import type { ApiError } from '@keeco/shared/api/errors';
import dayjs from 'dayjs';
import { CirclePause, CirclePlay, Pencil, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import {
  formatScheduleCondition,
  runStatusLabels,
  timezoneLabel,
  type AutomationRunRecord,
  type AutomationTask
} from './automationTaskModel';
import { AutomationResult } from './AutomationResult';

const { Text, Title } = Typography;

export interface AutomationTaskDetailProps {
  task?: AutomationTask;
  runs: AutomationRunRecord[];
  runsLoading: boolean;
  runsError: ApiError | null;
  runsRetry: () => void;
  changing: boolean;
  onEdit: (task: AutomationTask) => void;
  /** Performs the enablement write directly; the detail view owns the confirmation copy. */
  onToggleEnabled: (task: AutomationTask, enabled: boolean) => void;
  /** Performs the delete directly; the detail view owns the confirmation copy. */
  onRemove: (task: AutomationTask) => void;
  onAllRuns: (task: AutomationTask) => void;
  onEnablementNotice: (text: string) => void;
}

type Confirmation =
  | { kind: 'pause'; task: AutomationTask }
  | { kind: 'restore'; task: AutomationTask }
  | { kind: 'delete'; task: AutomationTask };

/**
 * The automation task detail view from the 2026-11 design: page header with
 * the task name, enablement state and actions, a 任务信息 card with the
 * trigger condition and execution settings, and a 最近运行 card linking to
 * the full run records.
 */
export function AutomationTaskDetail({
  task,
  runs,
  runsLoading,
  runsError,
  runsRetry,
  changing,
  onEdit,
  onToggleEnabled,
  onRemove,
  onAllRuns,
  onEnablementNotice
}: AutomationTaskDetailProps) {
  const interfaceLanguage = useInterfaceLanguage();
  void interfaceLanguage;
  const navigate = useNavigate();
  const location = useLocation();
  const [confirmation, setConfirmation] = useState<Confirmation>();
  const [selectedRun, setSelectedRun] = useState<AutomationRunRecord>();

  if (!task) return null;
  const recentRuns = runs.slice(0, 5);
  const condition = formatScheduleCondition(task.frequency);
  const zone = timezoneLabel(task.frequency.timezone);
  const changeTriggered = task.frequency.kind === 'change';

  const restoreBody = changeTriggered
    ? '将恢复对记忆变化的监听，检测到变化后按任务内容执行。已有运行记录会保留。'
    : `将恢复至「${condition}」的触发，时区为 ${zone}。恢复后将于下次执行时间开始执行。`;

  const confirmCopy =
    confirmation?.kind === 'pause'
      ? {
          title: interfaceCopy('暂停「{{v0}}」？', { v0: confirmation.task.name }),
          body: interfaceCopy('暂停后将停止按计划触发，已有运行记录会保留。你可以随时恢复执行。'),
          okText: interfaceCopy('暂停任务')
        }
      : confirmation?.kind === 'restore'
        ? {
            title: interfaceCopy('恢复「{{v0}}」？', { v0: confirmation.task.name }),
            body: interfaceCopy(restoreBody),
            okText: interfaceCopy('恢复任务')
          }
        : confirmation
          ? {
              title: interfaceCopy('删除「{{v0}}」？', { v0: confirmation.task.name }),
              body: interfaceCopy('删除后将停止触发，已有运行记录会保留，此操作不可撤销。'),
              okText: interfaceCopy('删除任务')
            }
          : undefined;

  function runConfirmAction(): void {
    if (!confirmation) return;
    const { kind, task: target } = confirmation;
    setConfirmation(undefined);
    if (kind === 'delete') {
      onRemove(target);
      return;
    }
    // The toggle echoes the definition digest the confirmation was reviewed
    // against, so a stale view can never flip an edited definition.
    onToggleEnabled(target, kind === 'restore');
  }

  return (
    <article className="automation-detail" aria-label={interfaceCopy('自动化任务详情')}>
      <header className="automation-detail-header">
        <div className="automation-detail-heading">
          <Title level={2}>{task.name}</Title>
          <Tag
            variant="filled"
            color={task.enabled ? 'blue' : 'default'}
            aria-label={task.enabled ? interfaceCopy('已开启') : interfaceCopy('已暂停')}
          >
            {task.enabled ? interfaceCopy('已开启') : interfaceCopy('已暂停')}
          </Tag>
        </div>
        <div className="automation-detail-actions">
          <Button icon={<Pencil size={15} />} onClick={() => onEdit(task)}>
            {interfaceCopy('编辑')}
          </Button>
          {task.enabled ? (
            <Button
              icon={<CirclePause size={15} />}
              loading={changing}
              onClick={() => setConfirmation({ kind: 'pause', task })}
            >
              {interfaceCopy('暂停')}
            </Button>
          ) : (
            <Button
              icon={<CirclePlay size={15} />}
              loading={changing}
              onClick={() => {
                if (!task.agentId?.trim()) {
                  onEnablementNotice(interfaceCopy('启用前请选择执行智能体'));
                  onEdit(task);
                  return;
                }
                setConfirmation({ kind: 'restore', task });
              }}
            >
              {interfaceCopy('恢复')}
            </Button>
          )}
          <Button
            type="text"
            danger
            icon={<Trash2 size={15} />}
            onClick={() => setConfirmation({ kind: 'delete', task })}
          >
            {interfaceCopy('删除')}
          </Button>
        </div>
      </header>

      <section className="automation-detail-card" aria-label={interfaceCopy('任务信息')}>
        <Title level={3}>{interfaceCopy('任务信息')}</Title>
        <p className="automation-detail-prompt">{task.prompt}</p>
        <dl className="automation-detail-fields">
          <div>
            <dt>{interfaceCopy('触发条件')}</dt>
            <dd>{condition}</dd>
          </div>
          {changeTriggered ? null : (
            <div>
              <dt>{interfaceCopy('时区')}</dt>
              <dd>{zone}</dd>
            </div>
          )}
          <div>
            <dt>{interfaceCopy('下次执行')}</dt>
            <dd>
              {task.enabled && task.nextDueAt
                ? dayjs(task.nextDueAt).format('YYYY-MM-DD HH:mm')
                : task.enabled
                  ? interfaceCopy('待计算')
                  : interfaceCopy('已暂停')}
            </dd>
          </div>
          <div>
            <dt>{interfaceCopy('执行对象')}</dt>
            <dd>
              {task.agentName ||
                interfaceCopy(task.agentId ? '智能体名称暂不可用' : '未选择智能体')}
            </dd>
          </div>
          <div>
            <dt>{interfaceCopy('模型')}</dt>
            <dd>{task.modelId === 'auto' ? interfaceCopy('沿用智能体模型') : task.modelId}</dd>
          </div>
          <div>
            <dt>{interfaceCopy('访问权限')}</dt>
            <dd>{task.permission}</dd>
          </div>
          <div>
            <dt>{interfaceCopy('完成后通知')}</dt>
            <dd>{task.notifyOnCompletion ? interfaceCopy('已开启') : interfaceCopy('已关闭')}</dd>
          </div>
          <div>
            <dt>{interfaceCopy('记录保留')}</dt>
            <dd>{interfaceCopy('执行后过期释放')}</dd>
          </div>
        </dl>
      </section>

      <section className="automation-detail-card" aria-label={interfaceCopy('最近运行')}>
        <div className="automation-detail-card-heading">
          <Title level={3}>{interfaceCopy('最近运行')}</Title>
          <Button type="link" onClick={() => onAllRuns(task)}>
            {interfaceCopy('全部运行记录')}
          </Button>
        </div>
        <QueryState
          isLoading={runsLoading}
          error={runsError}
          data={recentRuns}
          isEmpty={(data) => data.length === 0}
          onRetry={runsRetry}
          emptyDescription={interfaceCopy('暂无运行记录')}
          empty={
            <div className="automation-detail-runs-empty">
              <p>{interfaceCopy('暂无运行记录')}</p>
              <Text type="secondary">
                {interfaceCopy(
                  task.enabled
                    ? '任务将在满足触发条件时开始执行，结果会显示在这里。'
                    : '恢复任务后，将按触发条件执行。'
                )}
              </Text>
            </div>
          }
        >
          {(data) =>
            data.length ? (
              <div className="automation-detail-runs">
                {data.map((run) => (
                  <div key={run.id} className="automation-detail-run-row">
                    <div className="automation-detail-run-copy">
                      <strong>{run.automationName}</strong>
                      <Text type="secondary">
                        {interfaceCopy('计划于 {{v0}}', {
                          v0: dayjs(run.scheduledAt).format('M月D日 HH:mm')
                        })}
                      </Text>
                    </div>
                    <Tag
                      variant="filled"
                      color={
                        run.status === 'succeeded'
                          ? 'green'
                          : run.status === 'failed'
                            ? 'red'
                            : 'blue'
                      }
                    >
                      {run.pendingInteraction
                        ? interfaceCopy('待你处理')
                        : interfaceCopy(runStatusLabels[run.status])}
                    </Tag>
                    {run.sessionId ? (
                      <Button
                        type="link"
                        onClick={() =>
                          navigate('/session/' + encodeURIComponent(run.sessionId!), {
                            state: { sessionReturnTo: location.pathname + location.search }
                          })
                        }
                      >
                        {run.pendingInteraction
                          ? interfaceCopy('前往处理')
                          : interfaceCopy('打开会话')}
                      </Button>
                    ) : run.executionId && run.status === 'succeeded' ? (
                      <Button type="link" onClick={() => setSelectedRun(run)}>
                        {interfaceCopy('查看结果')}
                      </Button>
                    ) : null}
                  </div>
                ))}
              </div>
            ) : (
              <p className="automation-detail-runs-empty">
                {interfaceCopy('还没有运行记录，启用后将按触发条件执行。')}
              </p>
            )
          }
        </QueryState>
      </section>

      {confirmation && confirmCopy ? (
        <Modal
          open
          title={confirmCopy.title}
          okText={confirmCopy.okText}
          okButtonProps={confirmation.kind === 'delete' ? { danger: true } : undefined}
          cancelText={interfaceCopy('取消')}
          onCancel={() => setConfirmation(undefined)}
          onOk={runConfirmAction}
        >
          <Text type="secondary">{confirmCopy.body}</Text>
        </Modal>
      ) : null}
      {selectedRun?.executionId ? (
        <AutomationResult run={selectedRun} onClose={() => setSelectedRun(undefined)} />
      ) : null}
    </article>
  );
}
