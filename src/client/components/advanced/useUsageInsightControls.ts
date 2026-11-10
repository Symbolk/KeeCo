import { useMemo, useState, type Dispatch, type SetStateAction } from 'react';
import type { UsageQueryParams } from '../../shared/api';
import {
  buildUsageCallVolumeQueryParams,
  type UsageCallVolumePeriod
} from './UsageCallVolumeChart';
import type { UsageInsightMetric } from './UsageInsightBoard';

export interface UsageInsightControls {
  activeMetric: UsageInsightMetric;
  setActiveMetric: Dispatch<SetStateAction<UsageInsightMetric>>;
  period: UsageCallVolumePeriod;
  setPeriod: Dispatch<SetStateAction<UsageCallVolumePeriod>>;
  anchorDate: Date;
  setAnchorDate: Dispatch<SetStateAction<Date>>;
  queryParams: UsageQueryParams;
}

export type UsageInsightScopeParams = Readonly<Pick<UsageQueryParams, 'teamId' | 'userId'>>;

export function useUsageInsightControls(
  initialMetric: UsageInsightMetric = 'tokens',
  sections = 'trend_basic',
  initialPeriod: UsageCallVolumePeriod = 'month',
  scope?: UsageInsightScopeParams
): UsageInsightControls {
  const [activeMetric, setActiveMetric] = useState<UsageInsightMetric>(initialMetric);
  const [period, setPeriod] = useState<UsageCallVolumePeriod>(initialPeriod);
  const [anchorDate, setAnchorDate] = useState<Date>(() => new Date());
  const teamId = scope?.teamId;
  const userId = scope?.userId;
  const queryParams = useMemo<UsageQueryParams>(
    () => ({
      ...buildUsageCallVolumeQueryParams(period, anchorDate, activeMetric, sections),
      ...(teamId ? { teamId } : {}),
      ...(userId ? { userId } : {})
    }),
    [activeMetric, anchorDate, period, sections, teamId, userId]
  );

  return {
    activeMetric,
    setActiveMetric,
    period,
    setPeriod,
    anchorDate,
    setAnchorDate,
    queryParams
  };
}
