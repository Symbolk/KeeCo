import { useRef, useState } from 'react';
import { Button, Input, Modal } from '@keeco/components/basic';
import {
  ApiError,
  apiProblemCode,
  apiCommand,
  createClientIdempotencyKey
} from '@keeco/shared/api';

function currentOffset() {
  const minutes = -new Date().getTimezoneOffset();
  return `${minutes < 0 ? '-' : '+'}${String(Math.floor(Math.abs(minutes) / 60)).padStart(2, '0')}:${String(Math.abs(minutes) % 60).padStart(2, '0')}`;
}
export function ManualEventDialog({
  open,
  onClose,
  onSaved,
  assertActive
}: {
  open: boolean;
  onClose: () => void;
  onSaved: () => void;
  assertActive: () => void;
}) {
  const [title, setTitle] = useState('');
  const [start, setStart] = useState('');
  const [end, setEnd] = useState('');
  const [offset, setOffset] = useState(currentOffset);
  const [error, setError] = useState('');
  const [conflict, setConflict] = useState(false);
  const [busy, setBusy] = useState(false);
  const pending = useRef(false);
  const key = useRef(createClientIdempotencyKey('agenda-manual'));
  async function save() {
    if (pending.current || conflict) return;
    setError('');
    const match = /^([+-])(\d{2}):(\d{2})$/.exec(offset);
    if (
      !match ||
      Number(match[2]) > 14 ||
      Number(match[3]) > 59 ||
      (Number(match[2]) === 14 && Number(match[3]) !== 0)
    ) {
      setError('请输入有效的 UTC 偏移，例如 +08:00。');
      return;
    }
    const startsAt = `${start}:00${offset}`,
      endsAt = `${end}:00${offset}`;
    if (
      !title.trim() ||
      !Number.isFinite(Date.parse(startsAt)) ||
      !(Date.parse(endsAt) > Date.parse(startsAt))
    ) {
      setError('请填写标题，结束时间须晚于开始时间。');
      return;
    }
    pending.current = true;
    setBusy(true);
    try {
      assertActive();
      await apiCommand('/api/v1/meeting-agenda', {
        action: 'create-personal-event',
        commandKey: key.current,
        event: { title: title.trim(), startsAt, endsAt }
      });
      setTitle('');
      setStart('');
      setEnd('');
      key.current = createClientIdempotencyKey('agenda-manual');
      onSaved();
    } catch (cause) {
      setConflict(cause instanceof ApiError && apiProblemCode(cause) === 'agenda_command_conflict');
      setError(
        cause instanceof ApiError && (cause.status === 0 || cause.status >= 500)
          ? '服务暂时不可用，请重试。已填写内容已保留。'
          : cause instanceof Error
            ? cause.message
            : '创建失败，请重试。'
      );
    } finally {
      pending.current = false;
      setBusy(false);
    }
  }
  return (
    <Modal
      open={open}
      title="新建日程"
      overlaySize="standard"
      footer={null}
      onCancel={() => {
        if (!busy) onClose();
      }}
      closable={!busy}
      mask={{ closable: !busy }}
    >
      <form
        className="meeting-agenda-form"
        onSubmit={(event) => {
          event.preventDefault();
          void save();
        }}
      >
        <label>
          标题
          <Input
            aria-label="标题"
            autoFocus
            required
            maxLength={500}
            value={title}
            onChange={(event) => setTitle(event.target.value)}
            disabled={busy}
          />
        </label>
        <label>
          开始时间
          <Input
            aria-label="开始时间"
            type="datetime-local"
            required
            value={start}
            onChange={(event) => setStart(event.target.value)}
            disabled={busy}
          />
        </label>
        <label>
          结束时间
          <Input
            aria-label="结束时间"
            type="datetime-local"
            required
            value={end}
            onChange={(event) => setEnd(event.target.value)}
            disabled={busy}
          />
        </label>
        <label>
          时区（UTC 偏移）
          <Input
            aria-label="时区（UTC 偏移）"
            required
            value={offset}
            onChange={(event) => setOffset(event.target.value)}
            disabled={busy}
          />
        </label>
        {error && <p role="alert">{error}</p>}
        {conflict && (
          <Button
            onClick={() => {
              key.current = createClientIdempotencyKey('agenda-manual');
              setConflict(false);
              setError('已保留当前内容；点击创建将另外新增一条日程。');
            }}
          >
            保留当前内容，另建日程
          </Button>
        )}
        <div className="meeting-agenda-actions">
          <Button type="text" disabled={busy} onClick={onClose}>
            取消
          </Button>
          <Button type="primary" htmlType="submit" loading={busy} disabled={conflict}>
            创建
          </Button>
        </div>
      </form>
    </Modal>
  );
}
