import { formatDateTime } from '@keeco/shared/dateTime';
import { TodoSharingDialog } from './TodoSharing';
import { useTodoApi } from './TodoApi';
import { useState } from 'react';
import { Button, Checkbox, Drawer, Dropdown, Input, Modal, Tabs } from '@keeco/components/basic';
import { type PersonalTodo, type TodoDetails } from '@keeco/contracts';
import { createClientIdempotencyKey } from '@keeco/shared/api';
import { detailsOf, dueLabel, todoPriorities, todoStates } from './model';
import { TodoLinkList } from './TodoLinks';
import { TodoAgendaOverlap } from './TodoAgendaOverlap';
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
  const fields = [
    [
      '开始时间',
      !d.start
        ? '未设置'
        : d.start.kind === 'date'
          ? d.start.value
          : formatDateTime(d.start.value, d.timeZone)
    ],
    ['截止时间', dueLabel(todo) || '未设置'],
    ['时区', d.timeZone],
    [
      '负责人',
      todo.sharing?.members.find((m) => m.role === 'assignee')?.name ??
        todo.sharing?.ownerName ??
        '我'
    ],
    [
      '参与人',
      todo.sharing?.members
        .filter((m) => m.role === 'participant')
        .map((m) => m.name)
        .join('、') || '无'
    ],
    ['关联人员', d.people.map((p) => p.name).join('、') || '无'],
    [
      '提醒 / 重复',
      (d.reminders.map((m) => (m ? `提前 ${m} 分钟` : '到期时')).join('、') || '无提醒') +
        ' · ' +
        (d.recurrence
          ? `每 ${d.recurrence.interval} ${{ daily: '天', workdays: '个工作日', weekly: '周', monthly: '月' }[d.recurrence.frequency]}`
          : '不重复')
    ],
    ['清单 / 标签', [d.list, ...d.tags].filter(Boolean).join(' · ') || '无']
  ];
  return (
    <>
      <Drawer open title="待办详情" overlaySize="form" onClose={() => !busy && onClose()}>
        <div className="keeco-todo-detail">
          <h2>{todo.title}</h2>
          <div className="keeco-todo-actions">
            <span className="keeco-todo-badge">{todoStates[d.status]}</span>
            {d.priority !== 'none' && (
              <span className={d.priority === 'high' ? 'keeco-todo-error' : ''}>
                {todoPriorities[d.priority]}优先级
              </span>
            )}
            <span className="keeco-todo-spacer" />
            <Dropdown
              menu={{
                items: [
                  {
                    key: 'cancel',
                    label: '取消待办',
                    disabled: !canEdit || d.status === 'cancelled'
                  },
                  { key: 'delete', label: '删除待办', danger: true, disabled: !canDelete }
                ],
                onClick: ({ key }) => setConfirm(key as 'cancel' | 'delete')
              }}
              disabled={busy || !canEdit}
            >
              <Button>更多</Button>
            </Dropdown>
            {todo.sharing?.canShare && (
              <Button disabled={busy} onClick={() => setSharingOpen(true)}>
                指派与共享
              </Button>
            )}
            <Button variant="outlined" disabled={busy || !canEdit} onClick={onEdit}>
              编辑
            </Button>
            <Button
              type="primary"
              disabled={!canEdit}
              loading={busy}
              onClick={() =>
                void update({ ...d, status: todo.completed ? 'pending' : 'completed' })
              }
            >
              {todo.completed ? '重新打开' : '标记完成'}
            </Button>
          </div>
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
                  <Button disabled={!canEdit} onClick={onEdit}>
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
                  <Button disabled={!canEdit} onClick={onEdit}>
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
            <p role="alert" className="keeco-todo-error">
              {error}
            </p>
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
        {error && <p role="alert">{error}</p>}
      </Modal>
    </>
  );
}
