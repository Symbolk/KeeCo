import { describe, expect, it } from 'vitest';
import { beginActiveTenantScope, getActiveTenantScope } from './tenantScope';

describe('tenant scope lifecycle', () => {
  it('keeps the active tenant across a StrictMode cleanup and immediate remount', async () => {
    const firstMount = beginActiveTenantScope('tenant-a');
    expect(firstMount.changed).toBe(true);
    firstMount.release();

    const secondMount = beginActiveTenantScope('tenant-a');
    expect(secondMount.changed).toBe(false);
    await Promise.resolve();
    expect(getActiveTenantScope()).toBe('tenant-a');

    secondMount.release();
    await Promise.resolve();
    expect(getActiveTenantScope()).toBeNull();
  });
});
