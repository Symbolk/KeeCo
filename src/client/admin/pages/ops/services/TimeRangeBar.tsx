/**
 * 监控时间范围条：自定义起止（RangePicker）+ 快捷窗口（15秒/1分钟/5分钟/30分钟/1小时/6小时/24小时）。
 * 布局：自定义时间在左，固定时间间隔条在右。
 */
import { DatePicker, Segmented, Space } from '@keeco/components/basic';
import type { Dayjs } from 'dayjs';
import { MONITOR_RANGES } from '../instances/usePromRange';

export interface MonitorTimeRange {
  /** 快捷窗口索引（在 MONITOR_RANGES 内） */
  key: number;
  /** 自定义起始（Unix 秒）；null=快捷窗口 */
  from: number | null;
  /** 自定义结束（Unix 秒）；null=快捷窗口 */
  to: number | null;
}

/** 默认 6 小时（MONITOR_RANGES 索引 5） */
export const DEFAULT_MONITOR_RANGE: MonitorTimeRange = { key: 5, from: null, to: null };

function toUnix(value: Dayjs | null): number | null {
  return value ? Math.floor(value.valueOf() / 1000) : null;
}

export function TimeRangeBar({
  value,
  onChange
}: {
  value: MonitorTimeRange;
  onChange: (next: MonitorTimeRange) => void;
}) {
  const custom = value.from !== null;
  return (
    <Space wrap size={8} className="services-timerange">
      <DatePicker.RangePicker
        size="small"
        showTime={{ format: 'HH:mm:ss', defaultValue: undefined }}
        format="MM-DD HH:mm:ss"
        allowClear
        placeholder={['自定义开始', '自定义结束']}
        onCalendarChange={(dates) => {
          // 选完起止即生效
          const [start, end] = dates ?? [null, null];
          if (start && end) {
            const from = toUnix(start);
            const to = toUnix(end);
            if (to != null && from != null && to > from) {
              onChange({
                key: MONITOR_RANGES.length - 1,
                from,
                to
              });
            }
          }
        }}
      />
      <Segmented
        size="small"
        value={custom ? undefined : value.key}
        options={MONITOR_RANGES.map((item, index) => ({ label: item.label, value: index }))}
        onChange={(selected) => {
          const key = Number(selected);
          onChange({ key, from: null, to: null });
        }}
      />
    </Space>
  );
}
