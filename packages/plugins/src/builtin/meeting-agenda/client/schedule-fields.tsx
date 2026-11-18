import { interfaceCopy, useInterfaceLanguage } from '@keeco/shared/interfaceCopy';
import { DateTimePicker, Input, Select, TextArea } from '@keeco/components/basic';

export interface ScheduleDraft {
  title: string;
  calendar: string;
  start: string;
  end: string;
  zone: string;
  location: string;
  participants: string;
  description: string;
  reminderMinutesBefore: number | null;
}

export function ScheduleFields({
  draft,
  onChange,
  disabled,
  allDay = false,
  onTimeValidityChange,
  localDetails = true
}: {
  draft: ScheduleDraft;
  onChange: (patch: Partial<ScheduleDraft>) => void;
  disabled?: boolean;
  localDetails?: boolean;
  allDay?: boolean;
  onTimeValidityChange?: (field: 'start' | 'end', valid: boolean) => void;
}) {
  useInterfaceLanguage();
  return (
    <div className="keeco-agenda-form-grid">
      <label className="keeco-agenda-span-2">
        {interfaceCopy('标题')}
        <Input
          size="large"
          aria-label={interfaceCopy('标题')}
          required
          maxLength={500}
          value={draft.title}
          disabled={disabled}
          onChange={(event) => onChange({ title: event.target.value })}
        />
      </label>
      <label className="keeco-agenda-span-2">
        {interfaceCopy('日历')}
        <Input size="large" aria-label={interfaceCopy('日历')} readOnly value={draft.calendar} />
      </label>
      <label>
        {allDay ? interfaceCopy('开始日期') : interfaceCopy('开始时间')}
        <DateTimePicker
          size="large"
          aria-label={allDay ? interfaceCopy('开始日期') : interfaceCopy('开始时间')}
          dateOnly={allDay}
          onValidityChange={(valid) => onTimeValidityChange?.('start', valid)}
          value={draft.start}
          disabled={disabled}
          onChange={(start) => onChange({ start })}
        />
      </label>
      <label>
        {allDay ? interfaceCopy('结束日期') : interfaceCopy('结束时间')}
        <DateTimePicker
          size="large"
          aria-label={allDay ? interfaceCopy('结束日期') : interfaceCopy('结束时间')}
          dateOnly={allDay}
          onValidityChange={(valid) => onTimeValidityChange?.('end', valid)}
          value={draft.end}
          disabled={disabled}
          onChange={(end) => onChange({ end })}
        />
      </label>
      <label>
        {interfaceCopy('时区')}
        <Input
          size="large"
          aria-label={interfaceCopy('时区')}
          required
          value={draft.zone}
          disabled={disabled || allDay}
          onChange={(event) => onChange({ zone: event.target.value })}
        />
      </label>
      <label>
        {interfaceCopy('重复')}
        <Input
          size="large"
          aria-label={interfaceCopy('重复')}
          readOnly
          value={interfaceCopy('不重复')}
        />
      </label>
      <label className="keeco-agenda-span-2">
        {interfaceCopy('地点')}
        <Input
          size="large"
          aria-label={interfaceCopy('地点')}
          maxLength={512}
          value={draft.location}
          disabled={disabled}
          onChange={(event) => onChange({ location: event.target.value })}
        />
      </label>
      <label>
        {interfaceCopy('参与人')}
        <Input
          size="large"
          aria-label={interfaceCopy('参与人')}
          value={draft.participants}
          maxLength={20100}
          placeholder={interfaceCopy('用顿号或逗号分隔姓名')}
          readOnly={!localDetails}
          disabled={disabled}
          onChange={(event) => onChange({ participants: event.target.value })}
        />
      </label>
      <label>
        {interfaceCopy('提醒')}
        <Select
          virtual={false}
          size="large"
          aria-label={interfaceCopy('提醒')}
          value={allDay ? 'off' : (draft.reminderMinutesBefore ?? 'off')}
          disabled={disabled || !localDetails || allDay}
          options={[
            { value: 'off', label: interfaceCopy('不提醒') },
            ...[
              ...new Set([
                0,
                5,
                10,
                15,
                30,
                60,
                1440,
                ...(draft.reminderMinutesBefore === null ? [] : [draft.reminderMinutesBefore])
              ])
            ].map((value) => ({
              value,
              label: reminderLabel(value)
            }))
          ]}
          onChange={(value) =>
            onChange({ reminderMinutesBefore: value === 'off' ? null : Number(value) })
          }
        />
      </label>
      <label className="keeco-agenda-span-2">
        {interfaceCopy('描述')}
        <TextArea
          aria-label={interfaceCopy('描述')}
          size="large"
          autoSize={{ minRows: 1, maxRows: 4 }}
          value={draft.description}
          maxLength={20000}
          readOnly={!localDetails}
          disabled={disabled}
          onChange={(event) => onChange({ description: event.target.value })}
        />
      </label>
    </div>
  );
}

export function scheduleParticipants(value: string) {
  return [
    ...new Set(
      value
        .split(/[、,，;；\n]/)
        .map((name) => name.trim())
        .filter(Boolean)
    )
  ];
}

export function reminderLabel(value: number | null | undefined) {
  if (value === null) return interfaceCopy('不提醒');
  const minutes = value ?? 5;
  if (minutes === 0) return interfaceCopy('日程开始时');
  if (minutes === 1440) return interfaceCopy('提前 1 天');
  return interfaceCopy('提前 {{count}} 分钟', { count: minutes });
}
