import { expect, it } from 'vitest';
import { isEntityId } from '@keeco/ids';
import {
  PERMISSION_DEFINITIONS,
  ROLE_PERMISSION_GRANTS,
  permissionOperationClass
} from '@keeco/identity';

it('seeds app-store management only for administrators as a management operation', () => {
  const permission = PERMISSION_DEFINITIONS.find((entry) => entry.code === 'app-store.manage');
  expect(permission).toBeDefined();
  expect(isEntityId(permission?.id)).toBe(true);
  expect(
    Object.entries(ROLE_PERMISSION_GRANTS)
      .filter(([, grants]) => grants.includes('app-store.manage'))
      .map(([role]) => role)
      .sort()
  ).toEqual(['system_admin', 'tenant_admin']);
  expect(permissionOperationClass('app-store.manage')).toBe('management');
});
