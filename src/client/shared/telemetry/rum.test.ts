import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('web-vitals', () => ({
  onCLS: vi.fn(),
  onFCP: vi.fn(),
  onINP: vi.fn(),
  onLCP: vi.fn(),
  onTTFB: vi.fn()
}));

import { reportFrontendError } from './rum';

describe('frontend RUM privacy boundary', () => {
  const fetchMock = vi.fn().mockResolvedValue(new Response(null, { status: 202 }));

  beforeEach(() => {
    fetchMock.mockClear();
    vi.stubGlobal('fetch', fetchMock);
    Object.defineProperty(window.navigator, 'sendBeacon', { configurable: true, value: undefined });
  });

  it('reports only a bounded class and fingerprint, never the error message or stack', () => {
    const error = new TypeError('token=super-secret');
    error.stack = 'stack containing tenant-secret';

    reportFrontendError(error, 'page_boundary', 'admin');

    expect(fetchMock).toHaveBeenCalledOnce();
    const body = String(fetchMock.mock.calls[0]?.[1]?.body);
    expect(JSON.parse(body)).toMatchObject({
      app: 'admin',
      kind: 'error',
      name: 'TypeError',
      source: 'page_boundary'
    });
    expect(body).not.toContain('super-secret');
    expect(body).not.toContain('tenant-secret');
    expect(JSON.parse(body).fingerprint).toMatch(/^[a-f0-9]{8}$/);
  });
});
