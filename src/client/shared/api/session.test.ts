import { afterEach, describe, expect, it } from 'vitest';
import {
  classifyAuthChallenge,
  clearSessionHint,
  hasSessionHint,
  markSessionAbsent,
  markSessionPresent,
  persistSessionHint
} from './session';

afterEach(() => {
  markSessionAbsent();
  clearSessionHint();
});

describe('auth challenge classification', () => {
  it('treats a first visit as a missing session', () => {
    expect(classifyAuthChallenge()).toBe('missing');
    expect(hasSessionHint()).toBe(false);
  });

  it('treats a previously signed-in hint as expired after the in-memory flag drops', () => {
    markSessionPresent();
    markSessionAbsent();

    expect(hasSessionHint()).toBe(true);
    expect(classifyAuthChallenge()).toBe('expired');
  });

  it('keeps a persisted hint when only the in-memory flag is cleared', () => {
    persistSessionHint();
    markSessionAbsent();

    expect(classifyAuthChallenge()).toBe('expired');
  });
});
