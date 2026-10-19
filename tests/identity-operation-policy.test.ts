import { describe, expect, it } from 'vitest';
import {
  operationAvailable,
  permissionOperationClass,
  PERMISSION_OPERATIONS
} from '@keeco/identity';

describe('operation classification', () => {
  it('classifies by effect, including read-only governance and personal writes', () => {
    expect(permissionOperationClass('usage.view_all')).toBe('management');
    expect(permissionOperationClass('audit.view')).toBe('management');
    expect(permissionOperationClass('workflow.author')).toBe('self-service');
    expect(permissionOperationClass('usage.view_self')).toBe('self-service');
    expect(permissionOperationClass('mcp.call')).toBe('use');
  });
  it('refuses unknown and prototype property names on a use-only host', () => {
    for (const code of ['new.feature.read', 'constructor', '__proto__', 'toString']) {
      expect(permissionOperationClass(code)).toBeNull();
      expect(operationAvailable('use-only', code)).toBe(false);
    }
  });
  it('does not allow coarse management permissions through use-only runtimes', () => {
    for (const [code, kind] of Object.entries(PERMISSION_OPERATIONS))
      expect(operationAvailable('use-only', code)).toBe(kind !== 'management');
  });
});
