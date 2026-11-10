import { Button, DatePicker } from '@keeco/components/basic';
import dayjs from 'dayjs';
import { useTranslation } from 'react-i18next';
import type { UsageBillingPeriod } from '@keeco/shared/api';
import {
  type AnalysisRangeValue,
  type AnalysisTimePreset,
  getTimeDistance,
  matchTimePreset
} from './analysisTimeRange';

const { RangePicker } = DatePicker;

const presetLabels: Array<{ key: AnalysisTimePreset; labelKey: string }> = [
  { key: 'today', labelKey: 'common.dateRangeToday' },
  { key: 'week', labelKey: 'common.dateRangeWeek' },
  { key: 'month', labelKey: 'common.dateRangeMonth' },
  { key: 'year', labelKey: 'common.dateRangeYear' }
];

/** Page-level range control — owns metrics for the whole analysis dashboard. */
export function AnalysisRangeToolbar({
  range,
  onRangeChange,
  billingPeriod,
  billingActive = false,
  onBillingSelect
}: {
  range: AnalysisRangeValue;
  onRangeChange: (range: AnalysisRangeValue) => void;
  billingPeriod?: UsageBillingPeriod;
  billingActive?: boolean;
  onBillingSelect?: (range: AnalysisRangeValue) => void;
}) {
  const { t, i18n } = useTranslation();
  const activePreset = billingActive ? null : matchTimePreset(range);
  const billingRange = billingPeriodRange(billingPeriod);

  return (
    <div className="analysis-range-toolbar" key={i18n.language}>
      <div className="analysis-range-presets">
        {presetLabels.map((preset) => (
          <Button
            key={preset.key}
            type="text"
            className={activePreset === preset.key ? 'analysis-range-preset-active' : undefined}
            onClick={() => onRangeChange(getTimeDistance(preset.key))}
          >
            {t(preset.labelKey)}
          </Button>
        ))}
        {billingRange && onBillingSelect ? (
          <Button
            type="text"
            className={billingActive ? 'analysis-range-preset-active' : undefined}
            title={`${billingRange[0].format('YYYY-MM-DD')} ～ ${billingRange[1].format('YYYY-MM-DD')}`}
            onClick={() => onBillingSelect(billingRange)}
          >
            {t('common.dateRangeBilling')}
          </Button>
        ) : null}
      </div>
      <RangePicker
        className="analysis-range-picker"
        value={range}
        allowClear={false}
        variant="filled"
        onChange={(values) => {
          if (values?.[0] && values?.[1]) {
            onRangeChange([values[0].startOf('day'), values[1].endOf('day')]);
          }
        }}
      />
    </div>
  );
}

function billingPeriodRange(period?: UsageBillingPeriod): AnalysisRangeValue | null {
  const start = period?.start.match(/^(\d{4}-\d{2}-\d{2})/)?.[1];
  const end = period?.end.match(/^(\d{4}-\d{2}-\d{2})/)?.[1];
  if (!start || !end) return null;
  const from = dayjs(start).startOf('day');
  const to = dayjs(end).subtract(1, 'day').endOf('day');
  if (!from.isValid() || !to.isValid() || to.isBefore(from)) return null;
  return [from, to];
}
