import { describe, expect, it } from 'vitest';
import { nextOccurrence, normalizeSchedule } from '@keeco/automation';

const next = (schedule: unknown, after: string) =>
  nextOccurrence(schedule, new Date(after))?.toISOString() ?? null;
describe('automation calendar occurrences', () => {
  it('keeps a daily wall clock across both DST transitions', () => {
    const schedule = { kind: 'daily', time: '09:00', timezone: 'America/New_York' };
    expect(next(schedule, '2026-03-07T14:00:00Z')).toBe('2026-03-08T13:00:00.000Z');
    expect(next(schedule, '2026-10-31T13:00:00Z')).toBe('2026-11-01T14:00:00.000Z');
  });
  it('shifts nonexistent times forward and emits a repeated wall time only once', () => {
    expect(
      next({ kind: 'daily', time: '02:30', timezone: 'America/New_York' }, '2026-03-07T08:00:00Z')
    ).toBe('2026-03-08T07:30:00.000Z');
    const fold = { kind: 'daily', time: '01:30', timezone: 'America/New_York' };
    expect(next(fold, '2026-10-31T06:00:00Z')).toBe('2026-11-01T05:30:00.000Z');
    expect(next(fold, '2026-11-01T05:30:00Z')).toBe('2026-11-02T06:30:00.000Z');
  });
  it('handles half-hour DST and quarter-hour timezones', () => {
    expect(
      next(
        { kind: 'daily', time: '02:15', timezone: 'Australia/Lord_Howe' },
        '2026-10-03T00:00:00Z'
      )
    ).toBe('2026-10-03T15:45:00.000Z');
    expect(
      next({ kind: 'daily', time: '09:00', timezone: 'Asia/Kathmandu' }, '2026-01-01T00:00:00Z')
    ).toBe('2026-01-01T03:15:00.000Z');
  });
  it('clamps short months, respects leap years and Sunday=0 weekly schedules', () => {
    const monthly = { kind: 'monthly', time: '08:00', dayOfMonth: 31, timezone: 'Asia/Shanghai' };
    expect(next(monthly, '2026-01-31T00:00:00Z')).toBe('2026-02-28T00:00:00.000Z');
    expect(next(monthly, '2028-01-31T00:00:00Z')).toBe('2028-02-29T00:00:00.000Z');
    expect(next({ kind: 'weekly', time: '00:00', weekdays: [0] }, '2026-09-20T00:00:00Z')).toBe(
      '2026-09-27T00:00:00.000Z'
    );
  });
  it('normalizes definitions and exhausts one-shot instants strictly', () => {
    expect(
      normalizeSchedule({ kind: 'weekly', time: '10:00', weekdays: [6, 0, 6], dayOfMonth: 2 })
    ).toEqual({ kind: 'weekly', timezone: 'UTC', time: '10:00', weekdays: [0, 6] });
    const once = { kind: 'once', runAt: '2026-09-22T10:00:00+08:00' };
    expect(next(once, '2026-09-22T01:00:00Z')).toBe('2026-09-22T02:00:00.000Z');
    expect(next(once, '2026-09-22T02:00:00Z')).toBeNull();
    expect(() => normalizeSchedule({ kind: 'weekly', time: '10:00' })).toThrow();
    expect(() => normalizeSchedule({ kind: 'daily', time: '25:00' })).toThrow();
    expect(() =>
      normalizeSchedule({ kind: 'daily', time: '10:00', timezone: 'Not/AZone' })
    ).toThrow();
  });
  it('moves across a skipped date without duplicating the following occurrence', () => {
    const schedule = { kind: 'daily', time: '09:00', timezone: 'Pacific/Apia' };
    const first = next(schedule, '2011-12-29T19:00:00Z');
    expect(first).toBe('2011-12-30T19:00:00.000Z');
    expect(next(schedule, first!)).toBe('2011-12-31T19:00:00.000Z');
  });
});
