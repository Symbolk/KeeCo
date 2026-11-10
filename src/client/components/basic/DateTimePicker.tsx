import { useState } from 'react';
import { DatePicker, type DatePickerProps } from 'antd';
import dayjs from 'dayjs';
import utc from 'dayjs/plugin/utc';
import { dateFormat, dateTimeFormat, wallTimeFormat } from '@keeco/shared/dateTime';

dayjs.extend(utc);

type Props = Omit<
  DatePickerProps,
  'value' | 'defaultValue' | 'onChange' | 'format' | 'showTime' | 'picker' | 'multiple'
> & {
  value?: string | null;
  onChange: (value: string) => void;
  dateOnly?: boolean;
};

/** Wall-clock fields stay independent of the browser's time zone; the domain converts to instants. */
export function DateTimePicker({
  value,
  onChange,
  dateOnly = false,
  onKeyDown,
  onOpenChange,
  ...props
}: Props) {
  const [pickerOpen, setPickerOpen] = useState(false);
  return (
    <DatePicker
      {...props}
      value={value ? dayjs.utc(value) : null}
      format={dateOnly ? dateFormat : dateTimeFormat}
      showTime={dateOnly ? false : { format: 'HH:mm:ss' }}
      onOpenChange={(open) => {
        setPickerOpen(open);
        onOpenChange?.(open);
      }}
      onKeyDown={(event, preventDefault) => {
        if (event.key === 'Escape' && (props.open ?? pickerOpen)) event.stopPropagation();
        // Enter confirms the picker, not the surrounding create form.
        if (event.key === 'Enter') event.preventDefault();
        onKeyDown?.(event, preventDefault);
      }}
      onChange={(date) => onChange(date?.format(dateOnly ? dateFormat : wallTimeFormat) ?? '')}
    />
  );
}
