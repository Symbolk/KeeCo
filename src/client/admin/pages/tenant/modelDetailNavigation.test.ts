import { describe, expect, it, vi } from 'vitest';
import { modelDetailPath, openModelDetailInNewTab } from './modelDetailNavigation';

describe('modelDetailNavigation', () => {
  it('builds the tenant model detail path with id query', () => {
    expect(modelDetailPath('TenantA', 'model-1')).toBe('/tenant/models?tid=TenantA&id=model-1');
  });

  it('opens the detail page in a new browser tab', () => {
    const open = vi.fn();
    vi.stubGlobal('open', open);
    openModelDetailInNewTab('TenantA', 'model-1');
    expect(open).toHaveBeenCalledWith(
      '/tenant/models?tid=TenantA&id=model-1',
      '_blank',
      'noopener,noreferrer'
    );
  });
});
