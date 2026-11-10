import { interfaceLocale } from '@keeco/shared/interfaceLocale';
import type { PriceCurrency } from './api';

export type ModelPriceDisplayUnit = '1k' | '1m';

export type ModelPriceInputUnit = 'cny_1k' | 'cny_1m' | 'usd_1k' | 'usd_1m';

export const MODEL_PRICE_DISPLAY_OPTIONS: Array<{
  label: string;
  value: ModelPriceDisplayUnit;
}> = [
  { label: '/1M', value: '1m' },
  { label: '/1K', value: '1k' }
];

export const MODEL_PRICE_INPUT_OPTIONS: Array<{
  label: string;
  value: ModelPriceInputUnit;
  currency: PriceCurrency;
  displayUnit: ModelPriceDisplayUnit;
}> = [
  { label: '￥/1K', value: 'cny_1k', currency: 'CNY', displayUnit: '1k' },
  { label: '￥/1M', value: 'cny_1m', currency: 'CNY', displayUnit: '1m' },
  { label: '$/1K', value: 'usd_1k', currency: 'USD', displayUnit: '1k' },
  { label: '$/1M', value: 'usd_1m', currency: 'USD', displayUnit: '1m' }
];

export const DEFAULT_MODEL_PRICE_INPUT_UNIT: ModelPriceInputUnit = 'cny_1m';
export const DEFAULT_MODEL_PRICE_DISPLAY_UNIT: ModelPriceDisplayUnit = '1m';

export const SYSTEM_DEFAULT_MODEL_PRICING = {
  priceCurrency: 'CNY',
  inputPriceCurrency: 'CNY',
  outputPriceCurrency: 'CNY',
  cachePriceCurrency: 'CNY',
  inputPriceCentsPer1k: 0,
  outputPriceCentsPer1k: 0,
  cachePriceCentsPer1k: 0,
  implicitCacheHitPriceCentsPer1k: 0,
  explicitCacheReadPriceCentsPer1k: 0,
  explicitCacheCreate5mPriceCentsPer1k: 0,
  explicitCacheCreate1hPriceCentsPer1k: 0
} as const;

const PRICE_CALCULATION_DECIMALS = 8;

function normalizePriceNumber(value: number) {
  if (!Number.isFinite(value)) return 0;
  return Number(value.toFixed(PRICE_CALCULATION_DECIMALS));
}

export function modelPriceInputOption(unit?: ModelPriceInputUnit) {
  return (
    MODEL_PRICE_INPUT_OPTIONS.find((option) => option.value === unit) ??
    MODEL_PRICE_INPUT_OPTIONS.find((option) => option.value === DEFAULT_MODEL_PRICE_INPUT_UNIT)!
  );
}

export function modelPriceInputCurrency(unit: ModelPriceInputUnit): PriceCurrency {
  return modelPriceInputOption(unit).currency;
}

export function modelPriceInputLabel(unit?: ModelPriceInputUnit) {
  return modelPriceInputOption(unit).label;
}

export function modelPriceToMinorPer1k(
  value: number | null | undefined,
  unit: ModelPriceInputUnit
) {
  const option = modelPriceInputOption(unit);
  const displayMultiplier = option.displayUnit === '1m' ? 1000 : 1;
  return normalizePriceNumber(((value ?? 0) * 100) / displayMultiplier);
}

export function modelPriceFromMinorPer1k(
  minorPer1k: number | undefined,
  displayUnit: ModelPriceDisplayUnit
) {
  const displayMultiplier = displayUnit === '1m' ? 1000 : 1;
  return normalizePriceNumber(((minorPer1k ?? 0) / 100) * displayMultiplier);
}

export function modelPriceToPer1k(value: number | null | undefined, unit: ModelPriceInputUnit) {
  return normalizePriceNumber(modelPriceToMinorPer1k(value, unit) / 100);
}

export function modelPriceFromPer1k(
  pricePer1k: number | null | undefined,
  unit: ModelPriceInputUnit
) {
  const option = modelPriceInputOption(unit);
  const displayMultiplier = option.displayUnit === '1m' ? 1000 : 1;
  return normalizePriceNumber((Number(pricePer1k ?? 0) || 0) * displayMultiplier);
}

export function formatModelTokenPrice(
  minorPer1k: number | undefined,
  currency: PriceCurrency | undefined,
  displayUnit: ModelPriceDisplayUnit = DEFAULT_MODEL_PRICE_DISPLAY_UNIT
) {
  if (minorPer1k == null || !Number.isFinite(minorPer1k) || minorPer1k < 0) return '未配置';
  const symbol = currency === 'USD' ? '$' : '￥';
  const amount = modelPriceFromMinorPer1k(minorPer1k, displayUnit);
  return `${symbol}${amount.toLocaleString(interfaceLocale(), {
    minimumFractionDigits: displayUnit === '1m' ? 2 : 4,
    maximumFractionDigits: displayUnit === '1m' ? 4 : 6
  })}/${displayUnit === '1m' ? '1M' : '1K'}`;
}
