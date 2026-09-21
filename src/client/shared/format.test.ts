import { describe, expect, it } from 'vitest';
import {
  formatFullDateTime,
  formatTokens,
  formatTokenWindow,
  formatYuanByCurrency,
  parseTokenWindow
} from './format';

describe('formatFullDateTime', () => {
  it('formats timestamps as yyyy-mm-dd hh24:mm:ss', () => {
    expect(formatFullDateTime('2026-06-22T03:04:05')).toBe('2026-06-22 03:04:05');
  });

  it('returns a dash for empty or invalid timestamps', () => {
    expect(formatFullDateTime(undefined)).toBe('—');
    expect(formatFullDateTime('not-a-date')).toBe('—');
  });
});

describe('formatTokens', () => {
  it('formats Chinese token units as xxxx.00 / xx.00万 / xxx.xx亿', () => {
    expect(formatTokens(1234, 'zh-CN')).toBe('1,234.00');
    expect(formatTokens(16405000, 'zh-CN')).toBe('1640.50万');
    expect(formatTokens(123456789, 'zh-CN')).toBe('1.23亿');
  });

  it('formats English token units as xxxx.00 / xx.00K / xxx.00M / xxx.00B', () => {
    expect(formatTokens(999, 'en-US')).toBe('999.00');
    expect(formatTokens(1234, 'en-US')).toBe('1.23K');
    expect(formatTokens(1_640_500, 'en-US')).toBe('1.64M');
    expect(formatTokens(1_234_567_890, 'en-US')).toBe('1.23B');
  });
});

describe('token window helpers', () => {
  it('formats context windows as compact public-model labels', () => {
    expect(formatTokenWindow(128000)).toBe('128K');
    expect(formatTokenWindow(1000000)).toBe('1M');
    expect(formatTokenWindow('1M')).toBe('1M');
    expect(formatTokenWindow(1500000)).toBe('1.5M');
    expect(formatTokenWindow(0)).toBe('-');
  });

  it('parses numeric, K, and M context window inputs', () => {
    expect(parseTokenWindow('128K')).toBe(128000);
    expect(parseTokenWindow('1M')).toBe(1000000);
    expect(parseTokenWindow('1.5M')).toBe(1500000);
    expect(parseTokenWindow('1048576')).toBe(1048576);
    expect(parseTokenWindow('1,000,000')).toBe(1000000);
  });

  it('rejects ambiguous or unsafe context window inputs', () => {
    expect(parseTokenWindow('128KB')).toBeNull();
    expect(parseTokenWindow('1.2')).toBeNull();
    expect(parseTokenWindow('-1')).toBeNull();
    expect(parseTokenWindow(Number.MAX_SAFE_INTEGER + 1)).toBeNull();
  });
});

describe('formatYuanByCurrency', () => {
  it('formats converted mixed-currency settlement as one CNY total', () => {
    expect(
      formatYuanByCurrency(
        [
          { currency: 'CNY', cost: 12 },
          { currency: 'USD', cost: 1 }
        ],
        18.79
      )
    ).toBe('￥18.79');
  });

  it('keeps single-currency provider amounts in their original currency', () => {
    expect(formatYuanByCurrency([{ currency: 'USD', cost: 1 }], 1)).toBe('$1.00');
  });
});
