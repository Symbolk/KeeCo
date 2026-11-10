/**
 * 监控时间范围条：快捷窗口（15秒~24小时，默认 6 小时）+ 自定义起止。
 * 服务切换与指标视图切换保留当前范围；自定义历史窗口固定不滚动。
 */
import { DatePicker, Segmented, Typography } from '@keeco/components/basic';
import dayjs from 'dayjs';

export interface TimeRangeOption {
  label: string;
  seconds: number;
  step: number;
}

/** 快捷时间窗：15 秒 ~ 24 小时（步长按窗口自适应） */
export const MONITOR_RANGES: TimeRangeOption[] = [
  { label: '15 秒', seconds: 15, step: 1 },
  { label: '1 分钟', seconds: 60, step: 5 },
  { label: '5 分钟', seconds: 300, step: 15 },
  { label: '30 分钟', seconds: 1800, step: 30 },
  { label: '1 小时', seconds: 3600, step: 60 },
  { label: '6 小时', seconds: 21600, step: 300 },
  { label: '24 小时', seconds: 86400, step: 900 }
];

export const DEFAULT_MONITOR_RANGE_INDEX = 5;

export interface MonitorTimeRange {
  /** 快捷窗口索引（在 MONITOR_RANGES 内） */
  key: number;
  /** 自定义起始（Unix 秒）；null=快捷窗口 */
  from: number | null;
  /** 自定义结束（Unix 秒）；null=快捷窗口 */
  to: number | null;
}

export const DEFAULT_MONITOR_RANGE: MonitorTimeRange = {
  key: DEFAULT_MONITOR_RANGE_INDEX,
  from: null,
  to: null
};

/** 浏览器本地时区的 UTC 标注（如 UTC+08:00）。 */
function utcLabel(): string {
  const offset = -new Date().getTimezoneOffset();
  const sign = offset >= 0 ? '+' : '-';
  const hours = String(Math.floor(Math.abs(offset) / 60)).padStart(2, '0');
  const minutes = String(Math.abs(offset) % 60).padStart(2, '0');
  return `UTC${sign}${hours}:${minutes}`;
}

export function TimeRangeBar({
  value,
  onChange
}: {
  value: MonitorTimeRange;
  onChange: (next: MonitorTimeRange) => void;
}) {
  const dates: [dayjs.Dayjs, dayjs.Dayjs] | null =
    value.from !== null && value.to !== null
      ? [dayjs.unix(value.from), dayjs.unix(value.to)]
      : null;
  return (
    <div className="services-timerange">
      <div className="services-timerange-presets">
        <Segmented
          size="small"
          value={dates ? -1 : value.key}
          options={MONITOR_RANGES.map((item, index) => ({ label: item.label, value: index }))}
          onChange={(selected) => {
            onChange({ key: Number(selected), from: null, to: null });
          }}
        />
      </div>
      <DatePicker.RangePicker
        size="small"
        showTime={{ format: 'HH:mm:ss' }}
        value={dates}
        format="MM-DD HH:mm:ss"
        allowClear
        placeholder={['自定义开始', '自定义结束']}
        onChange={(dates) => {
          if (!dates) {
            onChange({ key: value.key, from: null, to: null });
            return;
          }
          const [start, end] = dates;
          if (start && end && end.unix() > start.unix()) {
            onChange({ key: value.key, from: start.unix(), to: end.unix() });
          }
        }}
      />
      <Typography.Text type="secondary" className="services-timerange-tz">
        {utcLabel()}
      </Typography.Text>
    </div>
  );
}
