import type { PriceCurrency } from '../../shared/api';
import {
  modelPriceFromPer1k,
  modelPriceInputCurrency,
  modelPriceToPer1k,
  type ModelPriceInputUnit
} from '../../shared/modelPricing';
import type { ModelCatalogFormValues, ModelCatalogPriceTierValues } from './ModelCatalogForm';

export interface CatalogPriceTierSource {
  minInputTokens: number;
  maxInputTokens?: number | null;
  minOutputTokens?: number;
  maxOutputTokens?: number | null;
  inputPricePer1k?: number;
  outputPricePer1k?: number;
  implicitCacheHitPricePer1k?: number;
  explicitCacheReadPricePer1k?: number;
  cacheCreationPricePer1k?: number;
  reasoningOutputPricePer1k?: number;
  imageOutputPricePer1k?: number;
  inputPriceCentsPer1k?: number;
  outputPriceCentsPer1k?: number;
  implicitCacheHitPriceCentsPer1k?: number;
  explicitCacheReadPriceCentsPer1k?: number;
  explicitCacheCreate5mPriceCentsPer1k?: number;
  explicitCacheCreate1hPriceCentsPer1k?: number;
}

export interface CatalogPriceFormSource extends Omit<CatalogPriceTierSource, 'minInputTokens'> {
  priceCurrency?: PriceCurrency;
  inputPriceCurrency?: PriceCurrency;
  outputPriceCurrency?: PriceCurrency;
  cachePriceCurrency?: PriceCurrency;
  priceTiers?: CatalogPriceTierSource[];
}

function currentPricePer1k(value?: number, legacyMinorPer1k?: number) {
  if (value !== undefined && value !== null) return Number(value) || 0;
  return (Number(legacyMinorPer1k ?? 0) || 0) / 100;
}

export function priceUnitForCurrency(currency?: PriceCurrency): ModelPriceInputUnit {
  return currency === 'USD' ? 'usd_1m' : 'cny_1m';
}

export function catalogPriceFormValues(
  record: CatalogPriceFormSource
): Pick<ModelCatalogFormValues, 'priceUnit' | 'priceTiers'> {
  const priceUnit = priceUnitForCurrency(
    record.priceCurrency ?? record.inputPriceCurrency ?? record.outputPriceCurrency
  );
  const tiers: CatalogPriceTierSource[] = record.priceTiers?.length
    ? record.priceTiers
    : [
        {
          minInputTokens: 0,
          maxInputTokens: null,
          minOutputTokens: 0,
          maxOutputTokens: null,
          inputPricePer1k: record.inputPricePer1k,
          outputPricePer1k: record.outputPricePer1k,
          implicitCacheHitPricePer1k: record.implicitCacheHitPricePer1k,
          explicitCacheReadPricePer1k: record.explicitCacheReadPricePer1k,
          cacheCreationPricePer1k: record.cacheCreationPricePer1k,
          reasoningOutputPricePer1k: record.reasoningOutputPricePer1k,
          imageOutputPricePer1k: record.imageOutputPricePer1k,
          inputPriceCentsPer1k: record.inputPriceCentsPer1k,
          outputPriceCentsPer1k: record.outputPriceCentsPer1k,
          implicitCacheHitPriceCentsPer1k: record.implicitCacheHitPriceCentsPer1k,
          explicitCacheReadPriceCentsPer1k: record.explicitCacheReadPriceCentsPer1k,
          explicitCacheCreate5mPriceCentsPer1k: record.explicitCacheCreate5mPriceCentsPer1k,
          explicitCacheCreate1hPriceCentsPer1k: record.explicitCacheCreate1hPriceCentsPer1k
        }
      ];

  return {
    priceUnit,
    priceTiers: tiers.map((tier) => ({
      minInputTokens: tier.minInputTokens,
      maxInputTokens: tier.maxInputTokens ?? null,
      minOutputTokens: tier.minOutputTokens ?? 0,
      maxOutputTokens: tier.maxOutputTokens ?? null,
      inputPrice: modelPriceFromPer1k(
        currentPricePer1k(tier.inputPricePer1k, tier.inputPriceCentsPer1k),
        priceUnit
      ),
      outputPrice: modelPriceFromPer1k(
        currentPricePer1k(tier.outputPricePer1k, tier.outputPriceCentsPer1k),
        priceUnit
      ),
      implicitCacheHitPrice: modelPriceFromPer1k(
        currentPricePer1k(tier.implicitCacheHitPricePer1k, tier.implicitCacheHitPriceCentsPer1k),
        priceUnit
      ),
      explicitCacheReadPrice: modelPriceFromPer1k(
        currentPricePer1k(tier.explicitCacheReadPricePer1k, tier.explicitCacheReadPriceCentsPer1k),
        priceUnit
      ),
      cacheCreationPrice: modelPriceFromPer1k(
        currentPricePer1k(
          tier.cacheCreationPricePer1k,
          tier.explicitCacheCreate5mPriceCentsPer1k ?? tier.explicitCacheCreate1hPriceCentsPer1k
        ),
        priceUnit
      ),
      reasoningOutputPrice: modelPriceFromPer1k(
        currentPricePer1k(tier.reasoningOutputPricePer1k),
        priceUnit
      ),
      imageOutputPrice: modelPriceFromPer1k(
        currentPricePer1k(tier.imageOutputPricePer1k),
        priceUnit
      )
    }))
  };
}

export function buildModelPriceTiersPayload(
  tiers: ModelCatalogPriceTierValues[] | undefined,
  unit: ModelPriceInputUnit
) {
  const rows = (tiers ?? []).map((tier) => ({
    minInputTokens: Number(tier.minInputTokens ?? 0),
    maxInputTokens:
      tier.maxInputTokens === null || tier.maxInputTokens === undefined
        ? null
        : Number(tier.maxInputTokens),
    minOutputTokens: Number(tier.minOutputTokens ?? 0),
    maxOutputTokens:
      tier.maxOutputTokens === null || tier.maxOutputTokens === undefined
        ? null
        : Number(tier.maxOutputTokens),
    inputPricePer1k: modelPriceToPer1k(tier.inputPrice, unit),
    outputPricePer1k: modelPriceToPer1k(tier.outputPrice, unit),
    implicitCacheHitPricePer1k: modelPriceToPer1k(tier.implicitCacheHitPrice, unit),
    explicitCacheReadPricePer1k: modelPriceToPer1k(tier.explicitCacheReadPrice, unit),
    cacheCreationPricePer1k: modelPriceToPer1k(tier.cacheCreationPrice, unit),
    reasoningOutputPricePer1k: modelPriceToPer1k(tier.reasoningOutputPrice, unit),
    imageOutputPricePer1k: modelPriceToPer1k(tier.imageOutputPrice, unit)
  }));
  if (rows.length === 0) return null;
  const inputBands = new Map<
    string,
    {
      minInputTokens: number;
      maxInputTokens: number | null;
      tiers: typeof rows;
    }
  >();
  for (const row of rows) {
    if (row.minInputTokens < 0 || row.minOutputTokens < 0) return null;
    if (row.maxInputTokens !== null && row.maxInputTokens <= row.minInputTokens) return null;
    if (row.maxOutputTokens !== null && row.maxOutputTokens < row.minOutputTokens) return null;
    const key = `${row.minInputTokens}:${row.maxInputTokens ?? 'open'}`;
    const band = inputBands.get(key) ?? {
      minInputTokens: row.minInputTokens,
      maxInputTokens: row.maxInputTokens,
      tiers: []
    };
    band.tiers.push(row);
    inputBands.set(key, band);
  }
  const bands = [...inputBands.values()].sort((a, b) => {
    if (a.minInputTokens !== b.minInputTokens) return a.minInputTokens - b.minInputTokens;
    return (
      (a.maxInputTokens ?? Number.POSITIVE_INFINITY) -
      (b.maxInputTokens ?? Number.POSITIVE_INFINITY)
    );
  });
  if (bands[0].minInputTokens !== 0) return null;
  const priceTiers: typeof rows = [];
  for (let bandIndex = 0; bandIndex < bands.length; bandIndex += 1) {
    const band = bands[bandIndex];
    if (bandIndex > 0 && bands[bandIndex - 1].maxInputTokens !== band.minInputTokens) return null;
    if (bandIndex === bands.length - 1 && band.maxInputTokens !== null) return null;
    const outputBands = [...band.tiers].sort((a, b) => a.minOutputTokens - b.minOutputTokens);
    if (outputBands[0].minOutputTokens !== 0) return null;
    for (let outputIndex = 0; outputIndex < outputBands.length; outputIndex += 1) {
      const outputBand = outputBands[outputIndex];
      if (outputIndex > 0) {
        const previousMaximum = outputBands[outputIndex - 1].maxOutputTokens;
        if (previousMaximum === null || previousMaximum + 1 !== outputBand.minOutputTokens) {
          return null;
        }
      }
      if (outputIndex === outputBands.length - 1 && outputBand.maxOutputTokens !== null) {
        return null;
      }
    }
    priceTiers.push(...outputBands);
  }
  const t0 = priceTiers[0];
  const currency = modelPriceInputCurrency(unit);
  return {
    priceTiers,
    flat: {
      priceCurrency: currency,
      inputPriceCurrency: currency,
      outputPriceCurrency: currency,
      cachePriceCurrency: currency,
      inputPricePer1k: t0.inputPricePer1k,
      outputPricePer1k: t0.outputPricePer1k,
      implicitCacheHitPricePer1k: t0.implicitCacheHitPricePer1k,
      explicitCacheReadPricePer1k: t0.explicitCacheReadPricePer1k,
      cacheCreationPricePer1k: t0.cacheCreationPricePer1k,
      reasoningOutputPricePer1k: t0.reasoningOutputPricePer1k,
      imageOutputPricePer1k: t0.imageOutputPricePer1k,
      maxOutputTokens: null as number | null
    }
  };
}
