import { describe, expect, it } from 'vitest';
import { importStudioForAgent, isPlatformNativeAgent } from './agentStudioAccess';

describe('agentStudioAccess', () => {
  it('Agent Studio 只接受平台原生智能体', () => {
    expect(isPlatformNativeAgent(undefined)).toBe(true);
    expect(isPlatformNativeAgent('native')).toBe(true);
    expect(isPlatformNativeAgent('oci')).toBe(false);
    expect(isPlatformNativeAgent('git')).toBe(false);
    expect(isPlatformNativeAgent('source')).toBe(false);
    expect(isPlatformNativeAgent('template')).toBe(false);
  });

  it('外部来源进入对应 Import Studio', () => {
    expect(importStudioForAgent('oci')).toBeUndefined();
    expect(importStudioForAgent('git')).toBe('git');
    expect(importStudioForAgent('source')).toBe('source');
    expect(importStudioForAgent('native')).toBeUndefined();
    expect(importStudioForAgent('template')).toBeUndefined();
  });
});
