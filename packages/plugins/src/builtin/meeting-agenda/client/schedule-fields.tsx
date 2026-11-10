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
  allDay = false
}: {
  draft: ScheduleDraft;
  onChange: (patch: Partial<ScheduleDraft>) => void;
  disabled?: boolean;
  allDay?: boolean;
}) {
  return (
    <div className="keeco-agenda-form-grid">
      <label className="keeco-agenda-span-2">
        标题
        <Input
          aria-label="标题"
          required
          maxLength={500}
          value={draft.title}
          disabled={disabled}
          onChange={(event) => onChange({ title: event.target.value })}
        />
      </label>
      <label className="keeco-agenda-span-2">
        日历
        <Input aria-label="日历" readOnly value={draft.calendar} />
      </label>
      <label>
        {allDay ? '开始日期' : '开始时间'}
        <DateTimePicker
          aria-label={allDay ? '开始日期' : '开始时间'}
          dateOnly={allDay}
          value={draft.start}
          disabled={disabled}
          onChange={(start) => onChange({ start })}
        />
      </label>
      <label>
        {allDay ? '结束日期' : '结束时间'}
        <DateTimePicker
          aria-label={allDay ? '结束日期' : '结束时间'}
          dateOnly={allDay}
          value={draft.end}
          disabled={disabled}
          onChange={(end) => onChange({ end })}
        />
      </label>
      <label>
        时区
        <Input
          aria-label="时区"
          required
          value={draft.zone}
          disabled={disabled || allDay}
          onChange={(event) => onChange({ zone: event.target.value })}
        />
      </label>
      <label>
        重复
        <Input aria-label="重复" readOnly value="不重复" />
      </label>
      <label className="keeco-agenda-span-2">
        地点
        <Input
          aria-label="地点"
          maxLength={512}
          value={draft.location}
          disabled={disabled}
          onChange={(event) => onChange({ location: event.target.value })}
        />
      </label>
      <label>
        参与人
        <Input aria-label="参与人" readOnly value="无" />
      </label>
      <label>
        提醒
        <Input aria-label="提醒" readOnly value="未设置" />
      </label>
      <label className="keeco-agenda-span-2">
        描述
        <TextArea aria-label="描述" readOnly value="" rows={2} />
      </label>
    </div>
  );
}
