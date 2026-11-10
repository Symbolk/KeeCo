import { describe, expect, it } from 'vitest';
import { computeCostPicos, resolvePricingAt } from '../packages/usage/src/pricing.js';
import { UsageMeter } from '../packages/usage/src/service.js';
import { InMemoryUsageStore } from '../packages/usage/src/memory.js';

const pricing = {
  currency: 'CNY',
  inputPer1k: '0.001',
  outputPer1k: '0.004',
  implicitCacheHitPer1k: '0.00002',
  timeOfDayPricing: {
    version: 1,
    timeZone: 'Asia/Shanghai',
    bands: [
      {
        start: '09:00',
        end: '12:00',
        prices: { inputPer1k: '0.002', outputPer1k: '0.008', implicitCacheHitPer1k: '0.00004' }
      },
      {
        start: '14:00',
        end: '18:00',
        prices: { inputPer1k: '0.002', outputPer1k: '0.008', implicitCacheHitPer1k: '0.00004' }
      }
    ]
  }
};
describe('admission-time pricing', () => {
  it.each([
    ['08:59:59', false],
    ['09:00:00', true],
    ['11:59:59', true],
    ['12:00:00', false],
    ['13:59:59', false],
    ['14:00:00', true],
    ['17:59:59', true],
    ['18:00:00', false],
    ['00:00:00', false],
    ['23:59:59', false]
  ])('selects Shanghai %s (peak=%s), including cache prices', (time, peak) => {
    const at = new Date(`2026-10-11T${time}+08:00`);
    const snapshot = resolvePricingAt(pricing, at)!;
    expect(snapshot.timeOfDayPricing).toBeUndefined();
    expect(snapshot.pricingResolvedAt).toBe(at.toISOString());
    expect(
      computeCostPicos(snapshot, {
        promptTokens: 1000,
        completionTokens: 1000,
        totalTokens: 2000,
        implicitCacheHitTokens: 500
      })
    ).toEqual({ currency: 'CNY', picos: peak ? 9_020_000_000n : 4_510_000_000n });
    expect(pricing.inputPer1k).toBe('0.001');
    expect(pricing.timeOfDayPricing.bands).toHaveLength(2);
  });
  it('rejects malformed, overlapping, or currency-changing bands even outside the band', () => {
    for (const schedule of [
      { ...pricing.timeOfDayPricing, version: 2 },
      { ...pricing.timeOfDayPricing, timeZone: 'Invalid/Zone' },
      { ...pricing.timeOfDayPricing, bands: [] },
      ...[
        { start: '18:00', end: '09:00', prices: { inputPer1k: '1' } },
        { start: '9:00', end: '12:00', prices: { inputPer1k: '1' } },
        { start: '10:00', end: '13:00', prices: { inputPer1k: '1' } },
        { start: '20:00', end: '21:00', prices: { currency: 'USD' } },
        { start: '20:00', end: '21:00', prices: { inputPer1k: '-1' } },
        { start: '20:00', end: '21:00', prices: { inputPer1k: null } }
      ].map((band) => ({
        ...pricing.timeOfDayPricing,
        bands: [...pricing.timeOfDayPricing.bands, band]
      }))
    ]) {
      expect(() =>
        resolvePricingAt(
          { ...pricing, timeOfDayPricing: schedule },
          new Date('2026-10-11T00:00:00Z')
        )
      ).toThrow();
    }
  });
  it('leaves fixed pricing unchanged and refuses unpinned scheduled settlement', async () => {
    const fixed = { currency: 'CNY', inputPer1k: '0.001', outputPer1k: '0.004' };
    expect(resolvePricingAt(fixed, new Date())).toBe(fixed);
    expect(
      computeCostPicos(fixed, { promptTokens: 1000, completionTokens: 1000, totalTokens: 2000 })
        ?.picos
    ).toBe(5_000_000_000n);
    expect(() =>
      computeCostPicos(pricing, { promptTokens: 1, completionTokens: 1, totalTokens: 2 })
    ).toThrow('admission-time snapshot');
    await expect(
      new UsageMeter(new InMemoryUsageStore()).reserve({
        tenantId: 'unused',
        subjectUserId: null,
        requestId: 'unused',
        modelCatalogId: 'unused',
        pricing,
        estimatedTokens: 1
      })
    ).rejects.toMatchObject({ code: 'billing_price_snapshot_required' });
  });
});
