import { interfaceCopy, useInterfaceLanguage } from '@keeco/shared/interfaceCopy';
import { DateTimePicker, Input, TextArea } from '@keeco/components/basic';

export interface ScheduleDraft {
  title: string;
  calendar: string;
  start: string;
  end: string;
  zone: string;
  location: string;
}

export function ScheduleFields({
  draft,
  onChange,
  disabled,
  allDay = false,
  onTimeValidityChange
}: {
  draft: ScheduleDraft;
  onChange: (patch: Partial<ScheduleDraft>) => void;
  disabled?: boolean;
  allDay?: boolean;
  onTimeValidityChange?: (field: 'start' | 'end', valid: boolean) => void;
}) {
  useInterfaceLanguage();
  return (
    <div className="keeco-agenda-form-grid">
      <label className="keeco-agenda-span-2">
        {interfaceCopy('标题')}
        <Input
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
        <Input aria-label={interfaceCopy('日历')} readOnly value={draft.calendar} />
      </label>
      <label>
        {allDay ? interfaceCopy('开始日期') : interfaceCopy('开始时间')}
        <DateTimePicker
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
          aria-label={interfaceCopy('时区')}
          required
          value={draft.zone}
          disabled={disabled || allDay}
          onChange={(event) => onChange({ zone: event.target.value })}
        />
      </label>
      <label>
        {interfaceCopy('重复')}
        <Input aria-label={interfaceCopy('重复')} readOnly value={interfaceCopy('不重复')} />
      </label>
      <label className="keeco-agenda-span-2">
        {interfaceCopy('地点')}
        <Input
          aria-label={interfaceCopy('地点')}
          maxLength={512}
          value={draft.location}
          disabled={disabled}
          onChange={(event) => onChange({ location: event.target.value })}
        />
      </label>
      <label>
        {interfaceCopy('参与人')}
        <Input aria-label={interfaceCopy('参与人')} readOnly value={interfaceCopy('无')} />
      </label>
      <label>
        {interfaceCopy('提醒')}
        <Input aria-label={interfaceCopy('提醒')} readOnly value={interfaceCopy('未设置')} />
      </label>
      <label className="keeco-agenda-span-2">
        {interfaceCopy('描述')}
        <TextArea aria-label={interfaceCopy('描述')} readOnly value="" rows={2} />
      </label>
    </div>
  );
}
