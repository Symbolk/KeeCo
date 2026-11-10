import { describe, expect, it } from 'vitest';
import { describeLocalRuntime, parseLocalRuntimeStatus } from './localRuntimeStatus';

type Capability = {
  domain:
    | 'identity'
    | 'sessions'
    | 'artifacts'
    | 'models'
    | 'secrets'
    | 'execution'
    | 'approvals'
    | 'composition'
    | 'connectivity'
    | 'maintenance';
  state: 'available' | 'unavailable' | 'locked' | 'unsupported';
  reason?: string;
};

function status(
  capabilities: Capability[],
  stage: 'data' | 'execution' = 'data',
  maintenance?: Record<string, unknown>
) {
  return {
    mode: 'personal-local' as const,
    stage,
    capabilities,
    ...(maintenance === undefined ? {} : { maintenance })
  };
}

const available = (domain: Capability['domain']): Capability => ({ domain, state: 'available' });

/** Server-shaped maintenance facts (A01 local-maintenance.ts defaults). */
function maintenance(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    diskScope: 'same-disk',
    lastRecoveryPointAt: null,
    recoveryPoints: 0,
    intervalMs: 6 * 60 * 60_000,
    nextSweepAt: null,
    staleAfterMs: 24 * 60 * 60_000,
    retention: { maxSnapshots: 8, maxAgeMs: 14 * 24 * 60 * 60_000 },
    lastError: null,
    ...overrides
  };
}

const pad = (value: number): string => String(value).padStart(2, '0');

/** Local calendar time, computed independently of the module under test. */
function localTime(ms: number): string {
  const date = new Date(ms);
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(
    date.getHours()
  )}:${pad(date.getMinutes())}`;
}

describe('local runtime capability view', () => {
  it('parses the frozen projection strictly', () => {
    const parsed = parseLocalRuntimeStatus(
      status([
        available('identity'),
        { domain: 'models', state: 'unavailable', reason: 'a2-slice-routes' }
      ])
    );
    expect(parsed.mode).toBe('personal-local');
    expect(parsed.capabilities).toHaveLength(2);
  });

  it('rejects a drifted payload instead of rendering guessed states', () => {
    expect(() =>
      parseLocalRuntimeStatus({
        ...status([available('identity')]),
        extra: true
      })
    ).toThrow('local_runtime_status_invalid');
    expect(() =>
      parseLocalRuntimeStatus({
        mode: 'cloud',
        stage: 'data',
        capabilities: []
      })
    ).toThrow('local_runtime_status_invalid');
    expect(() =>
      parseLocalRuntimeStatus(
        status([{ domain: 'models', state: 'degraded' as Capability['state'] }])
      )
    ).toThrow('local_runtime_status_invalid');
  });

  it('says all local domains are usable without inventing limitations', () => {
    const display = describeLocalRuntime(
      parseLocalRuntimeStatus(status([available('identity'), available('sessions')]))
    );
    expect(display.summary.tone).toBe('ready');
    expect(display.summary.label).toBe('本地能力可用');
    expect(display.limitations).toEqual([]);
  });

  it('names each unavailable domain with the server reason', () => {
    const display = describeLocalRuntime(
      parseLocalRuntimeStatus(
        status([
          available('identity'),
          { domain: 'models', state: 'unavailable', reason: 'a2-slice-routes' },
          { domain: 'maintenance', state: 'unavailable', reason: 'backup-sweep-pending' }
        ])
      )
    );
    expect(display.summary.tone).toBe('warning');
    expect(display.summary.label).toBe('本地能力受限 2 项');
    expect(display.limitations).toHaveLength(2);
    expect(display.limitations[0]?.text).toContain('模型');
    expect(display.limitations[0]?.text).toContain('后续切片');
    expect(display.limitations[1]?.text).toContain('备份任务尚未建立');
    expect(display.summary.detail).toContain('备份维护');
  });

  it('keeps an unknown reason verbatim rather than guessing a cause', () => {
    const display = describeLocalRuntime(
      parseLocalRuntimeStatus(
        status([{ domain: 'execution', state: 'unavailable', reason: 'future_slice_42' }])
      )
    );
    expect(display.limitations[0]?.text).toContain('原因代码：future_slice_42');
    expect(display.limitations[0]?.reason).toBe('future_slice_42');
  });

  it('distinguishes locked and unsupported from unavailable', () => {
    const locked = describeLocalRuntime(
      parseLocalRuntimeStatus(status([{ domain: 'secrets', state: 'locked' }]))
    );
    expect(locked.limitations[0]?.text).toContain('已锁定');
    const unsupported = describeLocalRuntime(
      parseLocalRuntimeStatus(status([{ domain: 'execution', state: 'unsupported' }]))
    );
    expect(unsupported.limitations[0]?.text).toContain('本机不支持');
    // No reason supplied is fine: the state itself is the honest fact.
    expect(unsupported.limitations[0]?.text).not.toContain('原因');
  });

  it('carries the delivery stage without changing the wording', () => {
    const display = describeLocalRuntime(
      parseLocalRuntimeStatus(status([available('identity')], 'execution'))
    );
    expect(display.stage).toBe('execution');
  });
});

describe('local runtime maintenance facts (S23)', () => {
  // A fixed instant; formatting goes through the viewer's local timezone, so
  // assertions compare against the same local-time computation.
  const POINT = Date.UTC(2026, 9, 18, 4, 30, 0);
  const DAY = 24 * 60 * 60_000;
  const HOUR = 60 * 60_000;

  it('renders a missing recovery point as none, never as epoch or now', () => {
    const display = describeLocalRuntime(
      parseLocalRuntimeStatus(status([available('maintenance')], 'data', maintenance())),
      POINT
    );
    expect(display.maintenance).not.toBeNull();
    expect(display.maintenance!.lastRecoveryPointAt).toBeNull();
    expect(display.maintenance!.lastRecoveryPointText).toBe('无可用恢复点');
    expect(display.maintenance!.stale).toBe(false);
    expect(display.maintenance!.staleText).toBeNull();
    expect(display.summary.detail).toContain('无可用恢复点');
    expect(display.summary.detail).not.toContain('1970');
    // `available` means the driver runs; it never promises a recovery point.
    expect(display.summary.tone).toBe('ready');
  });

  it('renders the measured file time, same-disk scope and retention verbatim', () => {
    const display = describeLocalRuntime(
      parseLocalRuntimeStatus(
        status(
          [available('maintenance')],
          'data',
          maintenance({
            lastRecoveryPointAt: POINT,
            recoveryPoints: 3,
            nextSweepAt: POINT + 6 * HOUR
          })
        )
      ),
      POINT + 60_000
    );
    const facts = display.maintenance!;
    expect(facts.lastRecoveryPointText).toBe(localTime(POINT));
    expect(facts.diskScopeText).toBe('同盘');
    expect(facts.recoveryPoints).toBe(3);
    expect(facts.retentionText).toBe('保留 8 份 / 14 天');
    expect(facts.intervalText).toBe('每 6 小时');
    expect(facts.nextSweepText).toBe(localTime(POINT + 6 * HOUR));
    expect(facts.stale).toBe(false);
    expect(display.summary.detail).toContain(`最近恢复点 ${localTime(POINT)}`);
    expect(display.summary.detail).toContain('同盘');
  });

  it('warns once the newest point is older than the server threshold', () => {
    const parsed = parseLocalRuntimeStatus(
      status(
        [available('maintenance')],
        'data',
        maintenance({ lastRecoveryPointAt: POINT, recoveryPoints: 1 })
      )
    );
    // Exactly at the threshold is not yet stale; one millisecond past is.
    expect(describeLocalRuntime(parsed, POINT + DAY).maintenance!.stale).toBe(false);
    const stale = describeLocalRuntime(parsed, POINT + DAY + 1);
    expect(stale.maintenance!.stale).toBe(true);
    expect(stale.maintenance!.staleText).toBe('超过 1 天未备份');
    expect(stale.summary.tone).toBe('warning');
    expect(stale.summary.label).toContain('备份过期');
    expect(stale.summary.detail).toContain(`最近恢复点 ${localTime(POINT)}`);
    expect(stale.summary.detail).toContain('超过 1 天未备份');
  });

  it('never claims staleness when there is no recovery point to age', () => {
    const display = describeLocalRuntime(
      parseLocalRuntimeStatus(status([available('maintenance')], 'data', maintenance())),
      POINT + 30 * DAY
    );
    expect(display.maintenance!.stale).toBe(false);
    expect(display.maintenance!.staleText).toBeNull();
    expect(display.summary.tone).toBe('ready');
  });

  it('surfaces the last pass failure verbatim beside the maintenance limitation', () => {
    const display = describeLocalRuntime(
      parseLocalRuntimeStatus(
        status(
          [{ domain: 'maintenance', state: 'unavailable', reason: 'backup-sweep-failed' }],
          'data',
          maintenance({ lastError: 'SQLITE_IOERR_WRITE' })
        )
      ),
      POINT
    );
    expect(display.limitations).toHaveLength(1);
    expect(display.limitations[0]!.text).toContain('上次备份任务未完成');
    expect(display.limitations[0]!.text).toContain('最近错误：SQLITE_IOERR_WRITE');
    expect(display.summary.detail).toContain('最近错误：SQLITE_IOERR_WRITE');
    expect(display.maintenance!.lastError).toBe('SQLITE_IOERR_WRITE');
  });

  it('does not imply maintenance facts when the server omitted the block', () => {
    const display = describeLocalRuntime(parseLocalRuntimeStatus(status([available('identity')])));
    expect(display.maintenance).toBeNull();
    expect(display.summary.detail).toBe('本地各领域均可用');
  });

  it('rejects a drifted scope instead of relabeling it as offsite-safe', () => {
    expect(() =>
      parseLocalRuntimeStatus({
        ...status([available('maintenance')]),
        maintenance: { ...maintenance(), diskScope: 'offsite' }
      })
    ).toThrow('local_runtime_status_invalid');
  });
});
