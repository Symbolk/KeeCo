import { describe, expect, it } from 'vitest';
import { findRuntimeResourceProfile, runtimeResourceProfile } from './runtimeRequirementProfiles';

describe('runtime requirement resource profiles', () => {
  it('recognizes a saved built-in profile', () => {
    const standard = runtimeResourceProfile('standard');
    expect(standard).toBeDefined();
    expect(findRuntimeResourceProfile({ ...standard!.resources })).toBe('standard');
  });

  it('keeps administrator overrides as custom requirements', () => {
    const standard = runtimeResourceProfile('standard');
    expect(findRuntimeResourceProfile({ ...standard!.resources, memoryMB: 6144 })).toBe('custom');
  });
});
