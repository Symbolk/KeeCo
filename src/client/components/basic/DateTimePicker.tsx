import { StatusNotice } from './StatusNotice';
import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { DatePicker, type DatePickerProps } from 'antd';
import dayjs from 'dayjs';
import utc from 'dayjs/plugin/utc';
import customParseFormat from 'dayjs/plugin/customParseFormat';
import { interfaceCopy, useInterfaceLanguage } from '@keeco/shared/interfaceCopy';
import './DateTimePicker.css';
import { enUS, zhCN } from './locales';
import { dateFormat, dateTimeFormat, wallTimeFormat } from '@keeco/shared/dateTime';

dayjs.extend(utc);
dayjs.extend(customParseFormat);

type Props = Omit<
  DatePickerProps,
  'value' | 'defaultValue' | 'onChange' | 'format' | 'showTime' | 'picker' | 'multiple'
> & {
  value?: string | null;
  onChange: (value: string) => void;
  dateOnly?: boolean;
  onValidityChange?: (valid: boolean) => void;
};

/** Wall-clock fields stay independent of the browser's time zone; the domain converts to instants. */
export function DateTimePicker({
  value,
  onChange,
  dateOnly = false,
  onKeyDown,
  onOpenChange,
  onBlur,
  onValidityChange,
  ...props
}: Props) {
  const language = useInterfaceLanguage();
  const [pickerOpen, setPickerOpen] = useState(false);
  const [invalid, setInvalid] = useState(false);
  const errorId = useId();
  const formats = dateOnly ? [dateFormat] : [dateTimeFormat, 'YYYY-MM-DD HH:mm'];
  const pickerValue = useMemo(() => (value ? dayjs.utc(value) : null), [value]);
  const previous = useRef({ value, dateOnly });
  useEffect(() => {
    if (previous.current.value !== value || previous.current.dateOnly !== dateOnly) {
      previous.current = { value, dateOnly };
      setInvalid(false);
      onValidityChange?.(true);
    }
  }, [value, dateOnly, onValidityChange]);
  return (
    <>
      <DatePicker
        {...props}
        value={pickerValue}
        needConfirm={false}
        locale={props.locale ?? (language.startsWith('en') ? enUS.DatePicker : zhCN.DatePicker)}
        format={formats}
        preserveInvalidOnBlur
        status={invalid ? 'error' : props.status}
        aria-describedby={
          [props['aria-describedby'], invalid ? errorId : undefined].filter(Boolean).join(' ') ||
          undefined
        }
        onBlur={(event, info) => {
          if (event.target instanceof HTMLInputElement) {
            const text = event.target.value;
            const valid =
              !text || formats.some((format) => dayjs.utc(text, format, true).isValid());
            setInvalid(!valid);
            onValidityChange?.(valid);
          }
          onBlur?.(event, info);
        }}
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
        onChange={(date) => {
          setInvalid(false);
          onValidityChange?.(true);
          onChange(date?.format(dateOnly ? dateFormat : wallTimeFormat) ?? '');
        }}
      />
      {invalid && (
        <StatusNotice
          as="span"
          tone="error"
          id={errorId}
          role="alert"
          className="keeco-date-time-error"
        >
          {interfaceCopy(
            dateOnly
              ? '请输入有效日期，格式为 YYYY-MM-DD。'
              : '请输入有效日期和时间，格式为 YYYY-MM-DD HH:mm 或 YYYY-MM-DD HH:mm:ss。'
          )}
        </StatusNotice>
      )}
    </>
  );
}
