import { describe, expect, it } from 'vitest';
import { initialStreamingMode } from './modelStreaming';

describe('initialStreamingMode', () => {
  it('always defaults to streaming regardless of capability metadata', () => {
    expect(
      initialStreamingMode({
        protocolCapabilities: {
          'openai.responses': { streaming: false, nonStreaming: true }
        }
      })
    ).toBe(true);
  });

  it('keeps streaming when capability evidence is absent', () => {
    expect(initialStreamingMode({})).toBe(true);
    expect(initialStreamingMode(undefined)).toBe(true);
  });
});
