import { describe, expect, it } from 'vitest';
import {
  classifyOsAuthorization,
  classifyReachability
} from '../../apps/api/src/interaction-availability.js';
describe('computer use availability facts', () => {
  it('does not collapse denial, revocation, reachability or OS permission', () => {
    expect(classifyReachability({ probeError: 'down', capabilities: null })).toBe('unreachable');
    expect(classifyReachability({ probeError: null, capabilities: { available: false } })).toBe(
      'reachable'
    );
    expect(
      classifyOsAuthorization([
        { permission: 'accessibility', state: 'granted' },
        { permission: 'screen_capture', state: 'denied' }
      ])
    ).toBe('denied');
    expect(
      classifyOsAuthorization([
        { permission: 'accessibility', state: 'granted' },
        { permission: 'screen_capture', state: 'prompt' }
      ])
    ).toBe('pending');
  });
});
