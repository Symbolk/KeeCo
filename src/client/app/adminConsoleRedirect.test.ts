import { describe, expect, it } from 'vitest';
import { legacyManagementSurfaceHref } from './adminConsoleRedirect';

describe('legacyManagementSurfaceHref', () => {
  it('moves a legacy tenant bookmark to the independent tenant console', () => {
    expect(
      legacyManagementSurfaceHref({
        pathname: '/admin/tenant/workflow',
        search: '?tid=tenant-1&id=workflow-1'
      })
    ).toBe('/tenant/workflow?tid=tenant-1&id=workflow-1');
  });

  it('moves a legacy platform bookmark to the independent platform site', () => {
    expect(
      legacyManagementSurfaceHref({
        pathname: '/platform/model-specs/',
        search: '?tab=active',
        hash: '#recent'
      })
    ).toBe('/center/model-specs?tab=active#recent');
  });
});
