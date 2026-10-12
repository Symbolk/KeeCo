import { describe, expect, it } from 'vitest';
import { modelPricingView } from '../packages/model-gateway/src/catalog/pricing-view.js';

describe('catalog pricing display compatibility', () => {
  it('projects decimal rates and per-field currencies without changing settlement data', () => {
    const pricing = {
      currency: 'USD',
      inputCurrency: 'CNY',
      inputPer1k: '0.001234567891',
      outputPer1k: '0',
      implicitCacheHitPer1k: '0.0001',
      explicitCacheReadPer1k: '0.0002',
      cacheCreationPer1k: '0.0003',
      reasoningOutputPer1k: '0.004',
      imageOutputPer1k: '0.005',
      cachePer1k: '0.6',
      inferencePricing: { 'openai.images': { unit: 'image', price: 1 } },
      timeOfDayPricing: { version: 1, timeZone: 'Asia/Shanghai', bands: [] },
      id: 'must-not-override-model-identity'
    };
    const before = structuredClone(pricing);
    expect(modelPricingView(pricing)).toEqual({
      priceCurrency: 'USD',
      inputPriceCurrency: 'CNY',
      outputPriceCurrency: 'USD',
      cachePriceCurrency: 'USD',
      inputPricePer1k: 0.001234567891,
      inputPriceCentsPer1k: 0.001234567891 * 100,
      outputPricePer1k: 0,
      outputPriceCentsPer1k: 0,
      implicitCacheHitPricePer1k: 0.0001,
      implicitCacheHitPriceCentsPer1k: 0.01,
      explicitCacheReadPricePer1k: 0.0002,
      explicitCacheReadPriceCentsPer1k: 0.02,
      cacheCreationPricePer1k: 0.0003,
      explicitCacheCreate5mPriceCentsPer1k: 0.03,
      reasoningOutputPricePer1k: 0.004,
      imageOutputPricePer1k: 0.005,
      cachePriceCentsPer1k: 0.6,
      inferencePricing: pricing.inferencePricing
    });
    expect(pricing).toEqual(before);
  });

  it('does not turn absent or invalid pricing into a free price', () => {
    for (const pricing of [
      null,
      {},
      { inputPer1k: null, outputPer1k: '' },
      { inputPer1k: 'broken', outputPer1k: -1 },
      { inputPer1k: true, outputPer1k: Infinity }
    ]) {
      expect(modelPricingView(pricing)).toEqual({});
    }
    expect(modelPricingView({ inputPer1k: 0 })).toMatchObject({ inputPricePer1k: 0 });
  });
});
