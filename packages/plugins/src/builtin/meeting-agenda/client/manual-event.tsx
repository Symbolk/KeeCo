import { useRef, useState } from 'react';
import { Button, Modal } from '@keeco/components/basic';
import {
  ApiError,
  apiProblemCode,
  apiCommand,
  createClientIdempotencyKey
} from '@keeco/shared/api';
import { agendaDraftInstant, agendaZone, viewerZone } from './schedule-format';
import { ScheduleFields, type ScheduleDraft } from './schedule-fields';

export function ManualEventDialog({
  open,
  calendar,
  onClose,
  onSaved,
  assertActive
}: {
  open: boolean;
  calendar: string;
  onClose: () => void;
  onSaved: (eventId?: string) => void;
  assertActive: () => void;
}) {
  const [viewer] = useState(() => viewerZone());
  const [draft, setDraft] = useState<ScheduleDraft>({
    title: '',
    calendar,
    start: '',
    end: '',
    zone: viewer.label,
    location: ''
  });
  const startInLocalZone =
    draft.zone === viewer.label && draft.start
      ? agendaDraftInstant(draft.start, draft.zone, viewer)
      : null;
  const displayedZone = startInLocalZone
    ? agendaZone(viewer.zone, new Date(startInLocalZone)).label
    : draft.zone;
  const [error, setError] = useState('');
  const [conflict, setConflict] = useState(false);
  const [busy, setBusy] = useState(false);
  const pending = useRef(false);
  const key = useRef(createClientIdempotencyKey('agenda-manual'));
  async function save() {
    if (pending.current || conflict) return;
    setError('');
    const startsAt = agendaDraftInstant(draft.start, draft.zone, viewer);
    const endsAt = agendaDraftInstant(draft.end, draft.zone, viewer);
    if (!startsAt || !endsAt || !draft.title.trim() || endsAt <= startsAt) {
      setError('请填写标题和有效时区，结束时间须晚于开始时间。');
      return;
    }
    const location = draft.location.trim();
    pending.current = true;
    setBusy(true);
    try {
      assertActive();
      const result = await apiCommand<{ event?: { id?: string } }>('/api/v1/meeting-agenda', {
        action: 'create-personal-event',
        commandKey: key.current,
        event: {
          title: draft.title.trim(),
          startsAt,
          endsAt,
          timeZone:
            draft.zone === viewer.label ? viewer.zone : draft.zone.trim().replace(/^UTC/, ''),
          ...(location ? { location: { name: location } } : {})
        }
      });
      setDraft({
        title: '',
        calendar,
        start: '',
        end: '',
        zone: viewer.label,
        location: ''
      });
      key.current = createClientIdempotencyKey('agenda-manual');
      onSaved(result.event?.id);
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
      overlaySize="form"
      onCancel={() => {
        if (!busy) onClose();
      }}
      closable={!busy}
      mask={{ closable: !busy }}
      footer={
        <>
          <Button type="text" disabled={busy} onClick={onClose}>
            取消
          </Button>
          <Button type="primary" loading={busy} disabled={conflict} onClick={() => void save()}>
            创建日程
          </Button>
        </>
      }
    >
      <form
        className="keeco-agenda-form"
        onSubmit={(event) => {
          event.preventDefault();
          void save();
        }}
      >
        <ScheduleFields
          draft={{ ...draft, calendar, zone: displayedZone }}
          disabled={busy}
          onChange={(patch) => setDraft((current) => ({ ...current, ...patch, calendar }))}
        />
        {error && <p role="alert">{error}</p>}
        {conflict && (
          <Button
            onClick={() => {
              key.current = createClientIdempotencyKey('agenda-manual');
              setConflict(false);
              setError('已保留当前内容；点击创建日程将另外新增一条日程。');
            }}
          >
            保留当前内容，另建日程
          </Button>
        )}
      </form>
    </Modal>
  );
}
