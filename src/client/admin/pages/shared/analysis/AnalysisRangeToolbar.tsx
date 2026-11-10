import { CalendarDays } from 'lucide-react';
import { ManagementRangePreset } from '@keeco/components/advanced/ManagementShellButton';
import { Button, DatePicker } from '@keeco/components/basic';
import { useTranslation } from 'react-i18next';
import type { UsageBillingPeriod } from '@keeco/shared/api';
import {
  billingPeriodRange,
  type AnalysisRangeValue,
  type AnalysisTimePreset,
  getRecentDays,
  getTimeDistance,
  isRecentDays,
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
  onBillingSelect,
  presentation = 'default'
}: {
  range: AnalysisRangeValue;
  onRangeChange: (range: AnalysisRangeValue) => void;
  billingPeriod?: UsageBillingPeriod;
  billingActive?: boolean;
  onBillingSelect?: (range: AnalysisRangeValue) => void;
  presentation?: 'default' | 'home';
}) {
  const { t, i18n } = useTranslation();
  const activePreset = billingActive ? null : matchTimePreset(range);
  const billingRange = billingPeriodRange(billingPeriod);

  if (presentation === 'home') {
    const recentActive = !billingActive && isRecentDays(range, 7);
    const monthActive = !billingActive && !recentActive && activePreset === 'month';
    return (
      <div className="analysis-range-toolbar analysis-range-toolbar-home" key={i18n.language}>
        <div className="analysis-range-presets">
          <ManagementRangePreset
            active={monthActive}
            onClick={() => onRangeChange(getTimeDistance('month'))}
          >
            {t('common.dateRangeMonth')}
          </ManagementRangePreset>
          <ManagementRangePreset
            active={recentActive}
            onClick={() => onRangeChange(getRecentDays(7))}
          >
            {t('common.dateRangeRecent7')}
          </ManagementRangePreset>
          <ManagementRangePreset
            active={billingActive}
            disabled={!billingRange || !onBillingSelect}
            title={
              billingRange
                ? `${billingRange[0].format('YYYY-MM-DD')} ～ ${billingRange[1].format('YYYY-MM-DD')}`
                : undefined
            }
            onClick={() => {
              if (billingRange && onBillingSelect) onBillingSelect(billingRange);
            }}
          >
            {t('common.dateRangeBillingPeriod')}
          </ManagementRangePreset>
        </div>
        <RangePicker
          className="analysis-range-picker keeco-compact-range-picker"
          prefix={<CalendarDays size={16} aria-hidden />}
          suffixIcon={null}
          value={range}
          allowClear={false}
          variant="borderless"
          format="MM/DD"
          separator=" — "
          onChange={(values) => {
            if (values?.[0] && values?.[1]) {
              onRangeChange([values[0].startOf('day'), values[1].endOf('day')]);
            }
          }}
        />
      </div>
    );
  }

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
