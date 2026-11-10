import { useState } from 'react';
import { Button, Input, Modal, DateTimePicker } from '@keeco/components/basic';
import { apiCommand, createClientIdempotencyKey, ApiError } from '@keeco/shared/api';
import { todoWallTime, todoWallToInstant, type AgendaEvent } from '@keeco/contracts';
import { AgendaTodoBacklinks } from './todo-backlinks';
export function PersonalEventDialog({
  event,
  onClose,
  onSaved
}: {
  event: AgendaEvent;
  onClose: () => void;
  onSaved: () => void;
}) {
  const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  const [title, setTitle] = useState(event.title),
    [start, setStart] = useState(
      event.allDay
        ? (event.calendarDates?.start ?? '')
        : event.startsAt
          ? todoWallTime(event.startsAt, zone).slice(0, 19)
          : ''
    ),
    [end, setEnd] = useState(
      event.allDay
        ? (event.calendarDates?.end ?? '')
        : event.endsAt
          ? todoWallTime(event.endsAt, zone).slice(0, 19)
          : ''
    ),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(''),
    [confirm, setConfirm] = useState(false),
    [conflict, setConflict] = useState(false),
    [pending, setPending] = useState<Record<string, unknown>>();
  async function save(remove = false) {
    if (busy || conflict) return;
    setError('');
    const from = event.allDay ? start : todoWallToInstant(start, zone),
      until = event.allDay ? end : todoWallToInstant(end, zone);
    if (!remove && (!title.trim() || ((start || end) && (!from || !until || until <= from)))) {
      setError('请填写名称；结束时间须晚于开始时间。');
      return;
    }
    const mutation = pending ?? {
      kind: remove ? 'delete' : 'update',
      commandKey: createClientIdempotencyKey('agenda-change'),
      expectedRevisionAt: event.revisionAt,
      ...(!remove
        ? {
            changes: {
              title: title.trim(),
              ...(start && end
                ? {
                    time: event.allDay
                      ? { kind: 'all-day', startDate: start, endDate: end }
                      : { kind: 'timed', startsAt: from, endsAt: until, timeZone: zone }
                  }
                : {})
            }
          }
        : {})
    };
    setPending(mutation);
    setBusy(true);
    try {
      await apiCommand('/api/v1/meeting-agenda', {
        action: 'mutate-event',
        sourceId: event.sourceId,
        eventId: event.id,
        mutation
      });
      onSaved();
      onClose();
    } catch (e) {
      setError(e instanceof Error ? e.message : '保存失败。');
      setConflict(e instanceof ApiError && e.status === 409);
      setConfirm(false);
    } finally {
      setBusy(false);
    }
  }
  const disabled = busy || !!pending;
  return (
    <>
      <Modal
        open
        title="日程详情"
        overlaySize="form"
        onCancel={() => !busy && onClose()}
        footer={
          <>
            <Button disabled={busy} onClick={onClose}>
              关闭
            </Button>
            <Button
              disabled={disabled || event.status === 'cancelled'}
              danger
              onClick={() => setConfirm(true)}
            >
              取消日程
            </Button>
            <Button
              type="primary"
              disabled={conflict || event.status === 'cancelled'}
              loading={busy}
              onClick={() => void save(pending?.kind === 'delete')}
            >
              {pending ? '重试原请求' : '保存'}
            </Button>
          </>
        }
      >
        <div className="meeting-agenda-form">
          <label>
            名称
            <Input
              value={title}
              maxLength={500}
              disabled={disabled}
              onChange={(e) => setTitle(e.target.value)}
            />
          </label>
          <label>
            {event.allDay ? '开始日期' : '开始时间'}
            <DateTimePicker
              aria-label={event.allDay ? '开始日期' : '开始时间'}
              dateOnly={event.allDay}
              value={start}
              disabled={disabled}
              onChange={setStart}
            />
          </label>
          <label>
            {event.allDay ? '结束日期（不含）' : '结束时间'}
            <DateTimePicker
              aria-label={event.allDay ? '结束日期（不含）' : '结束时间'}
              dateOnly={event.allDay}
              value={end}
              disabled={disabled}
              onChange={setEnd}
            />
          </label>
        </div>
        <AgendaTodoBacklinks eventId={event.id} />
        {error && <p role="alert">{error}</p>}
        {conflict && (
          <Button
            onClick={() => {
              onSaved();
              onClose();
            }}
          >
            关闭并刷新日程
          </Button>
        )}
      </Modal>
      <Modal
        open={confirm}
        title="取消日程？"
        okText="取消日程"
        okButtonProps={{ danger: true }}
        confirmLoading={busy}
        onCancel={() => !busy && setConfirm(false)}
        onOk={() => void save(true)}
      >
        已关联的待办会保留。
      </Modal>
    </>
  );
}
