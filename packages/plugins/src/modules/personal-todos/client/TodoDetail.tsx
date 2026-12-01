import { StatusNotice } from '@keeco/components/basic/StatusNotice';
import { formatDateTime } from '@keeco/shared/dateTime';
import { TodoSharingDialog } from './TodoSharing';
import { useTodoApi } from './TodoApi';
import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Button, Checkbox, Drawer, Dropdown, Input, Modal, Tabs } from '@keeco/components/basic';
import { type PersonalTodo, type ProjectCatalogView, type TodoDetails } from '@keeco/contracts';
import { apiGet, createClientIdempotencyKey } from '@keeco/shared/api';
import { detailsOf, dueLabel, todoPriorities, todoRepeatLabel, todoStates } from './model';
import { TodoAgendaOverlap } from './TodoAgendaOverlap';
import { TodoLinkList } from './TodoLinks';
export function TodoDetail({
  identity,
  todo,
  onClose,
  onEdit,
  onSaved,
  onRemoved
}: {
  identity: string;
  todo: PersonalTodo;
  onClose: () => void;
  onEdit: () => void;
  onSaved: (todo: PersonalTodo) => void;
  onRemoved: () => void;
}) {
  const { command: apiCommand, remote } = useTodoApi();
  const [sharingOpen, setSharingOpen] = useState(false);
  const canEdit = todo.sharing?.canEdit !== false,
    canDelete = todo.sharing?.canDelete !== false;
  const d = detailsOf(todo),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(''),
    [confirm, setConfirm] = useState<'delete' | 'cancel' | null>(null),
    [tab, setTab] = useState('details'),
    [comment, setComment] = useState('');
  const [submission, setSubmission] = useState<{ text: string; commandKey: string }>();
  async function update(details: TodoDetails, commentInput?: { text: string; commandKey: string }) {
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      const { todo: saved } = await apiCommand<{ todo: PersonalTodo }>(
        '/api/v1/personal-todos/' + todo.id,
        {
          title: todo.title,
          completed: details.status === 'completed',
          details,
          expectedRevision: todo.revision,
          ...(commentInput ? { comment: commentInput } : {})
        }
      );
      onSaved(saved);
      setConfirm(null);
      if (commentInput) {
        setSubmission(undefined);
        setComment('');
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : '保存失败。');
    } finally {
      setBusy(false);
    }
  }
  const projects = useQuery({
    queryKey: ['todo-projects', identity],
    queryFn: () => apiGet<ProjectCatalogView>('/api/v1/projects'),
    enabled: Boolean(d.projectId) && !remote,
    retry: false
  });
  const projectName =
    projects.data?.projects?.find((project) => project.id === d.projectId)?.name ?? '';
  const participants = [
    ...(todo.sharing?.members
      .filter((member) => member.role === 'participant')
      .map((member) => member.name) ?? []),
    ...d.people.map((person) => person.name)
  ];
  const fields = [
    [
      '开始时间',
      !d.start
        ? '未设置'
        : d.start.kind === 'date'
          ? d.start.value
          : formatDateTime(d.start.value, d.timeZone)
    ],
    ['截止时间', [dueLabel(todo) || '未设置', d.due ? d.timeZone : ''].filter(Boolean).join(' · ')],
    [
      '负责人',
      todo.sharing?.members.find((m) => m.role === 'assignee')?.name ??
        todo.sharing?.ownerName ??
        '我'
    ],
    ['参与人', [...new Set(participants)].join('、') || '无'],
    [
      '提醒 / 重复',
      (d.reminders.map((m) => (m ? `提前 ${m} 分钟` : '到期时')).join('、') || '无提醒') +
        ' · ' +
        (todoRepeatLabel(d) || '不重复')
    ],
    ['项目 / 标签', [projectName, d.list, ...d.tags].filter(Boolean).join(' · ') || '无']
  ];
  const actions = (
    <div className="keeco-todo-actions keeco-todo-detail-actions">
      <Dropdown
        autoFocus
        trigger={['click']}
        menu={{
          items: [
            { key: 'cancel', label: '取消待办', disabled: !canEdit || d.status === 'cancelled' },
            ...(todo.sharing?.canShare
              ? [{ key: 'share', label: '指派与共享', disabled: busy }]
              : []),
            { key: 'delete', label: '删除待办', danger: true, disabled: !canDelete }
          ],
          onClick: ({ key }) => {
            if (key === 'share') setSharingOpen(true);
            else setConfirm(key as 'cancel' | 'delete');
          }
        }}
        disabled={busy || (!canEdit && !canDelete && !todo.sharing?.canShare)}
      >
        <Button>更多</Button>
      </Dropdown>
      <Button variant="outlined" disabled={busy || !canEdit} onClick={onEdit}>
        编辑
      </Button>
      <Button
        type="primary"
        disabled={!canEdit}
        loading={busy}
        onClick={() => void update({ ...d, status: todo.completed ? 'pending' : 'completed' })}
      >
        {todo.completed ? '重新打开' : '标记完成'}
      </Button>
    </div>
  );
  return (
    <>
      <Drawer open title="待办详情" overlaySize="form" onClose={() => !busy && onClose()}>
        <div className="keeco-todo-detail">
          <h2>{todo.title}</h2>
          <div className="keeco-todo-detail-head">
            <div className="keeco-todo-status">
              <span className="keeco-todo-badge">{todoStates[d.status]}</span>
              {d.priority !== 'none' && (
                <span
                  className={
                    d.priority === 'high' ? 'keeco-todo-badge keeco-todo-error' : 'keeco-todo-badge'
                  }
                >
                  {todoPriorities[d.priority]}优先级
                </span>
              )}
            </div>
            {actions}
          </div>
          <div className="keeco-todo-detail-scroll">
            <Tabs
              activeKey={tab}
              onChange={setTab}
              items={[
                { key: 'details', label: '详情' },
                { key: 'activity', label: '活动与评论' }
              ]}
            />
            {tab === 'details' ? (
              <>
                <dl className="keeco-todo-properties">
                  {fields.map(([label, value]) => (
                    <div key={label}>
                      <dt>{label}</dt>
                      <dd>{value}</dd>
                    </div>
                  ))}
                </dl>
                <section className="keeco-todo-section">
                  <h3>描述</h3>
                  <p className="keeco-todo-description">{d.description || '暂无描述'}</p>
                </section>
                <section className="keeco-todo-section">
                  <header>
                    <h3>子待办</h3>
                    <Button variant="outlined" disabled={!canEdit} onClick={onEdit}>
                      ＋ 添加
                    </Button>
                    <span className="keeco-todo-meta">
                      {d.subtasks.filter((s) => s.completed).length} / {d.subtasks.length}
                    </span>
                  </header>
                  {d.subtasks.map((s, i) => (
                    <div className="keeco-todo-subtask" key={s.id ?? i}>
                      <Checkbox
                        disabled={busy || !canEdit}
                        checked={s.completed}
                        onChange={(e) =>
                          void update({
                            ...d,
                            subtasks: d.subtasks.map((sub, n) =>
                              n === i ? { ...sub, completed: e.target.checked } : sub
                            )
                          })
                        }
                      >
                        {s.title}
                      </Checkbox>
                    </div>
                  ))}
                </section>
                <section className="keeco-todo-section">
                  <header>
                    <h3>关联内容</h3>
                    <Button variant="outlined" disabled={!canEdit} onClick={onEdit}>
                      ＋ 添加
                    </Button>
                  </header>
                  <TodoLinkList links={d.links} />
                  {!remote &&
                    !todo.completed &&
                    d.status !== 'cancelled' &&
                    d.links.some((link) => link.kind === 'calendar') && (
                      <TodoAgendaOverlap
                        key={todo.id}
                        identity={identity}
                        eventIds={d.links
                          .filter((link) => link.kind === 'calendar')
                          .map((link) => link.target)}
                      />
                    )}
                </section>
              </>
            ) : (
              <section className="keeco-todo-section">
                <ol className="keeco-todo-activity">
                  {(todo.activity ?? []).map((e) => (
                    <li key={e.id}>
                      <div>
                        {
                          {
                            created: '创建了待办',
                            updated: '更新了待办',
                            completed: '完成了待办',
                            reopened: '重新打开了待办',
                            cancelled: '取消了待办',
                            comment: '评论',
                            shared: '更新了共享'
                          }[e.kind]
                        }
                        <span>{e.actorName}</span>
                        <time>{formatDateTime(e.at)}</time>
                      </div>
                      {e.text && <p>{e.text}</p>}
                    </li>
                  ))}
                </ol>
                <label>
                  评论
                  <Input.TextArea
                    aria-label="评论"
                    rows={3}
                    value={comment}
                    disabled={busy || !!submission}
                    maxLength={5000}
                    onChange={(e) => setComment(e.target.value)}
                  />
                </label>
                <Button
                  type="primary"
                  disabled={!comment.trim() || busy}
                  onClick={() => {
                    const body = submission ?? {
                      text: comment.trim(),
                      commandKey: createClientIdempotencyKey('todo-comment')
                    };
                    setSubmission(body);
                    void update(d, body);
                  }}
                >
                  {submission ? '重试评论' : '发表评论'}
                </Button>
              </section>
            )}
            {error && (
              <StatusNotice as="p" tone="error" role="alert" className="keeco-todo-error">
                {error}
              </StatusNotice>
            )}
            <footer className="keeco-todo-meta">
              {todo.sharing?.members.length
                ? '已共享'
                : todo.meetingAction
                  ? '来自会议'
                  : '仅自己可见'}
              <span>{formatDateTime(todo.updatedAt)} 更新</span>
            </footer>
          </div>
        </div>
      </Drawer>
      {sharingOpen && (
        <TodoSharingDialog todo={todo} onClose={() => setSharingOpen(false)} onSaved={onSaved} />
      )}
      <Modal
        open={confirm !== null}
        title={confirm === 'delete' ? '删除待办？' : '取消待办？'}
        okText={confirm === 'delete' ? '删除待办' : '取消待办'}
        okButtonProps={{ danger: confirm === 'delete' }}
        confirmLoading={busy}
        onCancel={() => !busy && setConfirm(null)}
        onOk={async () => {
          if (confirm === 'cancel') {
            await update({ ...d, status: 'cancelled' });
            return;
          }
          if (busy) return;
          setBusy(true);
          try {
            await apiCommand('/api/v1/personal-todos/' + todo.id + '/delete', {
              expectedRevision: todo.revision
            });
            onRemoved();
          } catch (e) {
            setError(e instanceof Error ? e.message : '删除失败。');
          } finally {
            setBusy(false);
          }
        }}
      >
        关联日程和资料会保留。
        {confirm === 'delete' ? '删除后无法从待办列表恢复。' : '可以重新编辑状态继续处理。'}
        {error && (
          <StatusNotice as="p" tone="error" role="alert">
            {error}
          </StatusNotice>
        )}
      </Modal>
    </>
  );
}
