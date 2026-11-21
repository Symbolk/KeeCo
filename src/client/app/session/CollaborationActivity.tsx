import { lazy, Suspense, useMemo, useState } from 'react';
import { Disclosure } from '@keeco/components/basic/Disclosure';
import { InlineTabs } from '@keeco/components/basic/InlineTabs';
import { interfaceCopy as copy, useInterfaceLanguage } from '@keeco/shared/interfaceCopy';
import type { SessionItemView } from './types';
import { collaborationActivities, taskStatus, type CollaborationTask } from './collaborationTasks';

const TaskDependencyGraph = lazy(() => import('./TaskDependencyGraph'));

function TaskDetails({
  task,
  byId
}: {
  task: CollaborationTask;
  byId: Map<string, CollaborationTask>;
}) {
  return (
    <div className="sess-task-info">
      {task.failure && <p role="status">{task.failure}</p>}
      {task.waits.length > 0 && (
        <p>
          {copy('依赖任务：')}
          {task.waits.map((id) => byId.get(id)?.title ?? copy('未载入的任务')).join('；')}
        </p>
      )}
      {task.runId || task.parentRunId ? (
        <Disclosure>
          <Disclosure.Summary>{copy('执行记录')}</Disclosure.Summary>
          {task.runId && (
            <p className="sess-muted">
              {copy('执行记录：')}
              {task.runId}
            </p>
          )}
          {task.parentRunId && (
            <p className="sess-muted">
              {copy('来源运行：')}
              {task.parentRunId}
            </p>
          )}
        </Disclosure>
      ) : (
        <p className="sess-muted">{copy('尚无执行记录')}</p>
      )}
    </div>
  );
}

/** Only authorized delegation updates supply task states and prerequisite edges. */
export default function CollaborationActivity({
  items,
  hasOlder = false
}: {
  items: readonly SessionItemView[];
  hasOlder?: boolean;
}) {
  const language = useInterfaceLanguage();
  const rows = useMemo(() => collaborationActivities(items, language), [items, language]);
  const visible = useMemo(() => rows.slice(-100), [rows]);
  const byId = useMemo(() => new Map(rows.map((row) => [row.id, row])), [rows]);
  const [view, setView] = useState('list');
  const [selected, select] = useState<string>();
  if (!rows.length) return null;
  const current = visible.find((row) => row.id === selected);
  const done = rows.filter(
    (r) => ['settled', 'succeeded'].includes(r.state) && r.resultValid !== false
  ).length;
  const attention = rows.filter(
    (r) =>
      ['failed', 'awaiting_resolution', 'waiting_question'].includes(r.state) ||
      r.resultValid === false
  ).length;
  const shownIds = new Set(visible.map((task) => task.id));
  const partial = visible.some((task) => task.waits.some((id) => !shownIds.has(id)));
  return (
    <Disclosure className="sess-activity" aria-label={copy('协作活动')}>
      <Disclosure.Summary>
        {copy('协作活动 · 已载入 ')}
        {rows.length}
        {copy(' 项 · 完成 ')}
        {done}
        {copy(' 项')}
        {attention ? copy(' · 待关注 {{v0}} 项', { v0: attention }) : ''}
      </Disclosure.Summary>
      {hasOlder && (
        <p className="sess-muted">{copy('仅统计已载入的记录，较早活动可通过加载历史查看。')}</p>
      )}
      <InlineTabs
        size="small"
        className="sess-collaboration-tabs"
        activeKey={view}
        onChange={setView}
        items={[
          {
            key: 'list',
            label: copy('任务列表'),
            children: (
              <ol className="sess-collaboration-tasks">
                {visible.map((task) => (
                  <li key={task.id}>
                    <Disclosure>
                      <Disclosure.Summary>
                        {task.title} · {taskStatus(task)}
                      </Disclosure.Summary>
                      <TaskDetails task={task} byId={byId} />
                    </Disclosure>
                  </li>
                ))}
              </ol>
            )
          },
          {
            key: 'graph',
            label: copy('依赖图'),
            children: view === 'graph' && (
              <>
                <Suspense fallback={<p role="status">{copy('正在加载…')}</p>}>
                  <TaskDependencyGraph tasks={visible} current={current?.id} select={select} />
                </Suspense>
                {partial && <p className="sess-muted">{copy('部分依赖任务不在当前视图中。')}</p>}
                {current && (
                  <section className="sess-graph-details" aria-label={copy('任务详情')}>
                    <strong>
                      {current.title} · {taskStatus(current)}
                    </strong>
                    <TaskDetails task={current} byId={byId} />
                  </section>
                )}
              </>
            )
          }
        ]}
      />
      {rows.length > 100 && (
        <p className="sess-muted">{copy('此处展示最近 100 项，完整记录保留在下方执行过程。')}</p>
      )}
    </Disclosure>
  );
}
