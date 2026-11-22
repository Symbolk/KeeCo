import { runInNewContext } from 'node:vm';
import { describe, expect, it } from 'vitest';
import workletSource from './asrCapture.worklet.js?raw';

type WorkletMessage = Int16Array | { type: 'flushed' };

interface CaptureProcessor {
  process(input: Float32Array[][]): boolean;
  port: { onmessage(event: { data: { type: 'flush' } }): void };
}

function createProcessor(sampleRate: number) {
  const messages: WorkletMessage[] = [];
  const processors: Record<string, new () => CaptureProcessor> = {};
  runInNewContext(workletSource, {
    sampleRate,
    Float32Array,
    Int16Array,
    AudioWorkletProcessor: class {
      port = {
        onmessage: null,
        postMessage: (message: WorkletMessage) => messages.push(message)
      };
    },
    registerProcessor: (name: string, processor: new () => CaptureProcessor) => {
      processors[name] = processor;
    }
  });
  return { processor: new processors['asr-capture-processor'](), messages };
}

describe('ASR capture worklet', () => {
  it.each([44_100, 48_000])('resamples one second at %i Hz to 16,000 PCM samples', (sampleRate) => {
    const { processor, messages } = createProcessor(sampleRate);
    for (let offset = 0; offset < sampleRate; offset += 128) {
      const input = new Float32Array(Math.min(128, sampleRate - offset)).fill(0.5);
      expect(processor.process([[input]])).toBe(true);
    }
    processor.port.onmessage({ data: { type: 'flush' } });

    const frames = messages.filter(
      (message): message is Int16Array => message instanceof Int16Array
    );
    expect(frames.reduce((count, frame) => count + frame.length, 0)).toBe(16_000);
    expect(frames.every((frame) => frame.length <= 1_600)).toBe(true);
    expect(frames.every((frame) => frame.every((sample) => sample === 16_383))).toBe(true);
    expect(messages.at(-1)).toEqual({ type: 'flushed' });
  });

  it('flushes a partial frame before acknowledging stop and clips PCM to its signed range', () => {
    const { processor, messages } = createProcessor(48_000);
    processor.process([[new Float32Array(128).fill(-2)]]);
    expect(messages).toHaveLength(0);

    processor.port.onmessage({ data: { type: 'flush' } });

    expect(messages).toHaveLength(2);
    expect(messages[0]).toEqual(new Int16Array(43).fill(-32_768));
    expect(messages[1]).toEqual({ type: 'flushed' });
  });
});
