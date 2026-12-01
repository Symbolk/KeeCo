import { expect, it } from 'vitest';
import { versionedBase } from '../packages/model-adapters/src/providers/endpoint-base.js';
import { versionedSpeechBase } from '../apps/api/src/gateway-tts-base.js';

const origin = 'https://provider.example.test';

it('keeps a numbered preview base for speech and chat', () => {
  for (const base of [`${origin}/api/v1beta1/`, `${origin}/api`, `${origin}/v1`]) {
    expect(versionedSpeechBase(base)).toBe(versionedBase(base));
  }
});
