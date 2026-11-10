import { describe, expect, it } from 'vitest';
import {
  assessContextBudget,
  type ContextModelCapacity,
  type ContextTokenCount
} from '@keeco/agent-runtime';

const input = {
  transcript: [{ role: 'user' as const, content: '中文😀 exact source' }],
  tools: []
};
const model: ContextModelCapacity = {
  modelId: 'model',
  routeId: 'route',
  upstreamModelId: 'upstream',
  protocol: 'fixture',
  contextWindowTokens: 100,
  maxOutputTokens: 30
};
const count = (lowerBound: number, upperBound = lowerBound): ContextTokenCount => ({
  method: 'fixture',
  version: '1',
  scope: 'provider-input',
  lowerBound,
  upperBound
});

describe('context capacity planning', () => {
  it('distinguishes proven fit, proven excess, uncertain interval and missing evidence', () => {
    expect(assessContextBudget(input, model, count(80), 20).decision).toBe('fits');
    expect(assessContextBudget(input, model, count(81), 20).reason).toBe('input-exceeds-capacity');
    expect(assessContextBudget(input, model, count(70, 90), 20).reason).toBe(
      'count-interval-overlaps-capacity'
    );
    expect(assessContextBudget(input, model, null, 20).reason).toBe('count-unavailable');
    expect(assessContextBudget(input, model, count(5), null).reason).toBe(
      'output-reservation-unavailable'
    );
    expect(assessContextBudget(input, model, count(101), null).decision).toBe('exceeded');
    expect(
      assessContextBudget(input, { ...model, contextWindowTokens: null }, count(200), 20).reason
    ).toBe('capacity-unavailable');
    expect(assessContextBudget(input, model, null, 31).reason).toBe('output-exceeds-capacity');
  });

  it('pins input and capability independently and refuses malformed counter intervals', () => {
    const before = JSON.stringify(input);
    const a = assessContextBudget(input, model, count(5), 20);
    const b = assessContextBudget(input, { ...model, contextWindowTokens: 200 }, count(5), 20);
    expect(a.inputDigest).toBe(b.inputDigest);
    expect(a.capabilityDigest).not.toBe(b.capabilityDigest);
    expect(JSON.stringify(input)).toBe(before);
    for (const invalid of [count(-1), count(9, 8), count(NaN), count(1.5), count(Infinity)])
      expect(() => assessContextBudget(input, model, invalid, 20)).toThrow();
    expect(() => assessContextBudget(input, model, count(3), -1)).toThrow();
  });
});
