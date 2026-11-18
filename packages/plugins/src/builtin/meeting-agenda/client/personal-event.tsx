import { i18n } from '@keeco/shared/i18n';
import { interfaceCopy, useInterfaceLanguage } from '@keeco/shared/interfaceCopy';
import { useRef, useState } from 'react';
import { Button, Modal } from '@keeco/components/basic';
import { apiCommand, createClientIdempotencyKey, ApiError } from '@keeco/shared/api';
import { todoWallTime, todoWallToInstant, type AgendaEvent } from '@keeco/contracts';
import { agendaZone, eventZone, viewerZone } from './schedule-format';
import { ScheduleFields, scheduleParticipants, type ScheduleDraft } from './schedule-fields';

function draftFrom(event: AgendaEvent, calendar: string): ScheduleDraft {
  const zone = eventZone(event);
  return {
    title: event.title,
    calendar,
    start: event.allDay
      ? (event.calendarDates?.start ?? '')
      : event.startsAt
        ? todoWallTime(event.startsAt, zone.zone).slice(0, 19)
        : '',
    end: event.allDay
      ? (event.calendarDates?.end ?? '')
      : event.endsAt
        ? todoWallTime(event.endsAt, zone.zone).slice(0, 19)
        : '',
    zone: i18n.language?.startsWith('en') ? zone.zone : zone.label,
    location: event.location?.name ?? '',
    participants: event.participants?.join('、') ?? '',
    description: event.description ?? '',
    reminderMinutesBefore:
      event.reminderMinutesBefore === undefined ? 5 : event.reminderMinutesBefore
  };
}

export function PersonalEventDialog({
  event,
  calendar,
  local = false,
  onClose,
  onSaved
}: {
  event: AgendaEvent;
  calendar: string;
  local?: boolean;
  onClose: () => void;
  onSaved: () => void;
}) {
  useInterfaceLanguage();
  const [original] = useState(() => draftFrom(event, calendar));
  const [draft, setDraft] = useState(original);
  const [invalidTimes, setInvalidTimes] = useState<Partial<Record<'start' | 'end', boolean>>>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | { copy: string }>('');
  const [conflict, setConflict] = useState(false);
  const [commandKey, setCommandKey] = useState(() => createClientIdempotencyKey('agenda-change'));
  const saving = useRef(false);
  const [syncRequired, setSyncRequired] = useState(false);
  async function save() {
    if (saving.current || conflict || event.status === 'cancelled') return;
    setError('');
    if (invalidTimes.start || invalidTimes.end) {
      setError({ copy: '请先修正标记的日期或时间。' });
      return;
    }
    const stored = eventZone(event);
    let zone = stored;
    if (draft.zone !== stored.label && draft.zone !== stored.zone) {
      const reference = event.startsAt ? new Date(event.startsAt) : new Date();
      const viewer = viewerZone(reference);
      const offset = draft.zone.trim().replace(/^UTC/, '');
      try {
        zone =
          [viewer, stored].find((item) => item.offset === 'UTC' + offset) ??
          agendaZone(offset, reference);
      } catch {
        setError({ copy: '请输入有效时区。' });
        return;
      }
    }
    const participants = scheduleParticipants(draft.participants);
    if (local && (participants.length > 100 || participants.some((name) => name.length > 200))) {
      setError({ copy: '最多填写 100 位参与人，每个姓名不超过 200 个字符。' });
      return;
    }
    const location = draft.location.trim();
    if (!local && event.location?.name && !location) {
      setError({ copy: '地点不能清空。' });
      return;
    }
    const timeChanged =
      draft.start !== original.start || draft.end !== original.end || draft.zone !== original.zone;
    const from = event.allDay
      ? draft.start
      : draft.start === original.start && zone.zone === stored.zone
        ? event.startsAt
        : todoWallToInstant(draft.start, zone.zone);
    const until = event.allDay
      ? draft.end
      : draft.end === original.end && zone.zone === stored.zone
        ? event.endsAt
        : todoWallToInstant(draft.end, zone.zone);
    if (!draft.title.trim() || (timeChanged && (!from || !until || until <= from))) {
      setError({ copy: '请填写标题；结束时间须晚于开始时间。' });
      return;
    }
    const mutation = {
      kind: 'update',
      commandKey,
      expectedRevisionAt: event.revisionAt,
      changes: {
        title: draft.title.trim(),
        ...(local
          ? {
              description: draft.description,
              participants,
              ...(draft.reminderMinutesBefore !== original.reminderMinutesBefore
                ? { reminderMinutesBefore: draft.reminderMinutesBefore }
                : {}),
              ...(!location && original.location ? { location: null } : {})
            }
          : {}),
        ...(location && location !== original.location
          ? {
              location: {
                name: location,
                ...(event.location?.address ? { address: event.location.address } : {})
              }
            }
          : {}),
        ...(timeChanged && draft.start && draft.end
          ? {
              time: event.allDay
                ? { kind: 'all-day', startDate: draft.start, endDate: draft.end }
                : { kind: 'timed', startsAt: from, endsAt: until, timeZone: zone.zone }
            }
          : {})
      }
    };
    saving.current = true;
    setBusy(true);
    try {
      let needsSync = syncRequired;
      if (!needsSync) {
        const result = await apiCommand<{ synchronization?: string }>('/api/v1/meeting-agenda', {
          action: 'mutate-event',
          sourceId: event.sourceId,
          eventId: event.id,
          mutation
        });
        needsSync = result.synchronization === 'required';
        if (needsSync) setSyncRequired(true);
      }
      if (needsSync) {
        await apiCommand('/api/v1/meeting-agenda', {
          action: 'sync-calendar',
          sourceId: event.sourceId
        });
      }
      onSaved();
      onClose();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : { copy: '保存失败。已保留本次输入。' });
      setConflict(cause instanceof ApiError && cause.status === 409);
    } finally {
      saving.current = false;
      setBusy(false);
    }
  }
  return (
    <Modal
      open
      title={interfaceCopy('编辑日程')}
      overlaySize="form"
      bodyLayout="long-form"
      onCancel={() => !busy && onClose()}
      closable={!busy}
      mask={{ closable: !busy }}
      footer={
        <>
          <Button type="text" disabled={busy} onClick={onClose}>
            {interfaceCopy('取消')}
          </Button>
          <Button
            type="primary"
            disabled={conflict || event.status === 'cancelled'}
            loading={busy}
            onClick={() => void save()}
          >
            {syncRequired ? interfaceCopy('重试同步') : interfaceCopy('保存')}
          </Button>
        </>
      }
    >
      <form
        className="keeco-agenda-form"
        onSubmit={(formEvent) => {
          formEvent.preventDefault();
          void save();
        }}
      >
        <ScheduleFields
          localDetails={local}
          onTimeValidityChange={(field, valid) =>
            setInvalidTimes((current) => ({ ...current, [field]: !valid }))
          }
          draft={{ ...draft, calendar }}
          allDay={event.allDay}
          disabled={busy || syncRequired || event.status === 'cancelled'}
          onChange={(patch) => {
            setCommandKey(createClientIdempotencyKey('agenda-change'));
            setDraft((current) => ({ ...current, ...patch }));
          }}
        />
        {error && (
          <p role="alert">{typeof error === 'string' ? error : interfaceCopy(error.copy)}</p>
        )}
        {conflict && (
          <Button
            onClick={() => {
              onSaved();
              onClose();
            }}
          >
            {interfaceCopy('关闭并刷新日程')}
          </Button>
        )}
      </form>
    </Modal>
  );
}
