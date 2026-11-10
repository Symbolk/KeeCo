import { interfaceCopy, useInterfaceLanguage } from '@keeco/shared/interfaceCopy';
import { Disclosure } from '@keeco/components/basic/Disclosure';
import { Button as ControlButton } from '@keeco/components/basic/Controls';
import { ChevronRight, Cpu, Plug } from 'lucide-react';
import type { CollaborationRunView } from '@keeco/shared/api';
import { CollaborationActivityProgress } from './CollaborationActivityProgress';
import { CollaborationProcessStatus } from './CollaborationRunInvocationTrace';
import { presentCollaborationRunActivity } from './collaborationRunActivityItems';

/** The same durable Harness activities used by snapshots, replay and execution records. */
export function CollaborationRuntimeProcess({
  run,
  history = false,
  showProgress = true,
  onOpenPlugins
}: {
  run?: CollaborationRunView;
  history?: boolean;
  showProgress?: boolean;
  onOpenPlugins?: () => void;
}) {
  const interfaceLanguage = useInterfaceLanguage();
  void interfaceLanguage;
  const activities = (run?.activities ?? []).filter((item) => item.process);
  if (!activities.length || !run) return null;
  const latest = activities.findLast((item) => item.status === 'running') ?? activities.at(-1)!;
  const live =
    !history && ['planning', 'running'].includes(run.status) && latest.status === 'running';
  const progress = latest.process?.progress;
  const visible = activities.slice(-12);
  return (
    <Disclosure className="collaboration-runtime-process" aria-label={interfaceCopy('运行与能力')}>
      <Disclosure.Summary>
        <span className="collaboration-runtime-process-heading">
          <Cpu size={15} aria-hidden />
          <strong>{interfaceCopy('运行与能力')}</strong>
          <span>{live ? latest.process!.attribution.name : run.presentation.label}</span>
          <ChevronRight size={14} aria-hidden />
        </span>
        {live && showProgress ? (
          <CollaborationActivityProgress
            label={interfaceCopy('当前运行进度')}
            completed={progress?.completed}
            total={progress?.total}
          />
        ) : null}
      </Disclosure.Summary>
      <ol aria-label={interfaceCopy('运行记录')}>
        {visible.map((activity) => {
          const presentation = presentCollaborationRunActivity(activity);
          const counters = activity.process!.progress;
          return (
            <li key={activity.activityId} data-runtime-activity-id={activity.activityId}>
              <div>
                <strong>{presentation.title}</strong>
                <small>{presentation.detail}</small>
              </div>
              <CollaborationProcessStatus
                status={
                  activity.status === 'succeeded' &&
                  activity.process!.copyKey.contractId === 'harness.tool.v1'
                    ? 'returned'
                    : activity.status === 'running' && !live
                      ? run.status
                      : activity.status
                }
              />
              {counters && counters.total > 0 ? (
                <small className="collaboration-runtime-work-count">
                  {interfaceCopy('已处理 ')}
                  {counters.completed} / {counters.total}
                </small>
              ) : null}
            </li>
          );
        })}
      </ol>
      <footer>
        <span>
          {activities.length > 12
            ? interfaceCopy('显示最近 12 条运行记录')
            : interfaceCopy('随本轮执行更新')}
        </span>
        {!history && onOpenPlugins ? (
          <ControlButton htmlType="button" onClick={onOpenPlugins}>
            <Plug size={13} aria-hidden />
            {interfaceCopy('查看本轮插件')}
          </ControlButton>
        ) : null}
      </footer>
    </Disclosure>
  );
}
