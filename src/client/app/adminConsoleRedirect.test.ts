import { describe, expect, it } from 'vitest';
import { legacyManagementSurfaceHref } from './adminConsoleRedirect';

describe('legacyManagementSurfaceHref', () => {
  it('moves a legacy tenant bookmark to the console', () => {
    expect(
      legacyManagementSurfaceHref({
        pathname: '/admin/tenant/workflow',
        search: '?tid=tenant-1&id=workflow-1'
      })
    ).toBe('/console/workflow?tid=tenant-1&id=workflow-1');
  });

  it('keeps a platform bookmark on the platform entry', () => {
    expect(
      legacyManagementSurfaceHref({
        pathname: '/platform/model-specs/',
        search: '?tab=active',
        hash: '#recent'
      })
    ).toBe('/platform/model-specs?tab=active#recent');
  });
});
