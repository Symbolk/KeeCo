import { describe, expect, it } from 'vitest';
import { hasPermission, rolePermissions } from './rbac';

describe('agent.manage permission', () => {
  it('grants tenant admins only among non-wildcard roles', () => {
    expect(rolePermissions.tenant_admin).toContain('agent.manage');
    expect(hasPermission(['tenant_admin'], 'agent.manage')).toBe(true);
    expect(hasPermission(['member'], 'agent.manage')).toBe(false);
    expect(hasPermission(['platform_operator'], 'agent.manage')).toBe(false);
  });
});
