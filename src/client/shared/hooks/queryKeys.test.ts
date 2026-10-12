import { hashKey } from '@tanstack/react-query';
import { describe, expect, it } from 'vitest';
import {
  buildUsageCallVolumeQueryParams,
  type UsageCallVolumePeriod
} from '@keeco/components/advanced/UsageCallVolumeChart';
import type { UsageInsightMetric } from '@keeco/components/advanced/UsageInsightBoard';
import { queryKeys } from './queryKeys';

describe('usage query keys', () => {
  it('isolates every time-range and metric combination in the cache', () => {
    const periods: UsageCallVolumePeriod[] = ['day', 'week', 'month', 'year'];
    const metrics: UsageInsightMetric[] = ['tokens', 'cost', 'requests'];
    const anchorDate = new Date(2026, 6, 13, 12);
    const hashes = new Set<string>();

    for (const period of periods) {
      for (const metric of metrics) {
        const params = {
          ...buildUsageCallVolumeQueryParams(period, anchorDate, metric, 'totals,trend_basic'),
          teamId: 'team-a'
        };
        hashes.add(hashKey(queryKeys.usage.tenant(params)));
      }
    }

    expect(hashes.size).toBe(periods.length * metrics.length);
  });

  it('isolates team scope, member scope, and requested sections', () => {
    const base = buildUsageCallVolumeQueryParams(
      'month',
      new Date(2026, 6, 13, 12),
      'tokens',
      'totals,trend_basic'
    );

    expect(hashKey(queryKeys.usage.tenant({ ...base, teamId: 'team-a' }))).not.toBe(
      hashKey(queryKeys.usage.tenant({ ...base, teamId: 'team-b' }))
    );
    expect(hashKey(queryKeys.usage.tenant({ ...base, userId: 'user-a' }))).not.toBe(
      hashKey(queryKeys.usage.tenant({ ...base, userId: 'user-b' }))
    );
    expect(hashKey(queryKeys.usage.tenant({ ...base, teamId: 'team-a' }))).not.toBe(
      hashKey(queryKeys.usage.tenant({ ...base, userId: 'user-a' }))
    );
    expect(hashKey(queryKeys.usage.tenant(base))).not.toBe(
      hashKey(queryKeys.usage.tenant({ ...base, sections: 'totals' }))
    );
  });

  it('isolates LLM context request ids and pagination cursors', () => {
    expect(hashKey(queryKeys.usage.llmContext('request-a', { afterId: 0, limit: 100 }))).not.toBe(
      hashKey(queryKeys.usage.llmContext('request-b', { afterId: 0, limit: 100 }))
    );
    expect(hashKey(queryKeys.usage.llmContext('request-a', { afterId: 0, limit: 100 }))).not.toBe(
      hashKey(queryKeys.usage.llmContext('request-a', { afterId: 42, limit: 100 }))
    );
  });
});

describe('agent lifecycle query keys', () => {
  it('separates project semantics, editor layout, construction, and releases', () => {
    const keys = [
      queryKeys.agentLifecycle.agent('project-a'),
      queryKeys.agentLifecycle.draft('project-a'),
      queryKeys.agentLifecycle.editor('project-a'),
      queryKeys.agentLifecycle.ociStudioSnapshot('project-a'),
      queryKeys.agentLifecycle.candidateConfiguration('project-a', 'candidate-a'),
      queryKeys.agentLifecycle.construction('project-a', 'run-a'),
      queryKeys.agentLifecycle.releases('project-a')
    ].map(hashKey);

    expect(new Set(keys).size).toBe(keys.length);
    expect(hashKey(queryKeys.agentLifecycle.draft('project-a'))).not.toBe(
      hashKey(queryKeys.agentLifecycle.draft('project-b'))
    );
    expect(hashKey(queryKeys.agentLifecycle.construction('project-a', 'run-a'))).not.toBe(
      hashKey(queryKeys.agentLifecycle.construction('project-a', 'run-b'))
    );
    expect(
      hashKey(queryKeys.agentLifecycle.candidateConfiguration('project-a', 'candidate-a'))
    ).not.toBe(
      hashKey(queryKeys.agentLifecycle.candidateConfiguration('project-a', 'candidate-b'))
    );
  });
});
