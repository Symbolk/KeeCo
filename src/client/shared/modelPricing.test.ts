import { describe, expect, it } from 'vitest';
import {
  DEFAULT_MODEL_PRICE_DISPLAY_UNIT,
  DEFAULT_MODEL_PRICE_INPUT_UNIT,
  formatModelTokenPrice,
  modelPriceFromPer1k,
  modelPriceFromMinorPer1k,
  modelPriceInputLabel,
  modelPriceInputOption,
  modelPriceToPer1k,
  modelPriceToMinorPer1k
} from './modelPricing';

describe('model pricing unit conversion', () => {
  it('distinguishes missing prices from explicitly free models', () => {
    expect(formatModelTokenPrice(undefined, 'CNY')).toBe('未配置');
    expect(formatModelTokenPrice(Number.NaN, 'CNY')).toBe('未配置');
    expect(formatModelTokenPrice(0, 'CNY')).toBe('￥0.00/1M');
  });
  it('defaults missing input/display units to /1M', () => {
    expect(DEFAULT_MODEL_PRICE_INPUT_UNIT).toBe('cny_1m');
    expect(DEFAULT_MODEL_PRICE_DISPLAY_UNIT).toBe('1m');
    expect(modelPriceInputOption()).toMatchObject({ value: 'cny_1m', displayUnit: '1m' });
    expect(modelPriceInputLabel()).toBe('￥/1M');
    expect(formatModelTokenPrice(2.8, 'CNY')).toBe('￥28.00/1M');
  });

  it('normalizes floating point residue when converting per-1K storage to per-1M display', () => {
    expect(modelPriceFromMinorPer1k(2.8, '1m')).toBe(28);
    expect(formatModelTokenPrice(2.8, 'CNY', '1m')).toBe('￥28.00/1M');
  });

  it('normalizes floating point residue when converting per-1M input back to per-1K storage', () => {
    expect(modelPriceToMinorPer1k(28, 'cny_1m')).toBe(2.8);
  });

  it('converts the current model_price_tiers major-currency contract', () => {
    expect(modelPriceToPer1k(28, 'cny_1m')).toBe(0.028);
    expect(modelPriceFromPer1k(0.028, 'cny_1m')).toBe(28);
  });
});
