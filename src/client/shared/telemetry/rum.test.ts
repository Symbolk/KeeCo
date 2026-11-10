import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('web-vitals', () => ({
  onCLS: vi.fn(),
  onFCP: vi.fn(),
  onINP: vi.fn(),
  onLCP: vi.fn(),
  onTTFB: vi.fn()
}));

import {
  reportFrontendError,
  reportProductMetric,
  setRumLocationProtocolReaderForTest
} from './rum';

describe('frontend RUM privacy boundary', () => {
  const fetchMock = vi.fn().mockResolvedValue(new Response(null, { status: 202 }));

  beforeEach(() => {
    fetchMock.mockClear();
    vi.stubGlobal('fetch', fetchMock);
    Object.defineProperty(window.navigator, 'sendBeacon', { configurable: true, value: undefined });
  });

  afterEach(() => {
    vi.restoreAllMocks();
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
  it('sends only the closed product schema and rejects invalid samples before transport', () => {
    reportProductMetric('question_wait_ms', 1500);
    expect(JSON.parse(String(fetchMock.mock.calls[0]?.[1]?.body))).toEqual({
      app: 'app',
      kind: 'product_metric',
      name: 'question_wait_ms',
      value: 1500,
      release: ''
    });
    reportProductMetric('approval_shown', 2);
    reportProductMetric('first_message_ms', Number.NaN);
    expect(fetchMock).toHaveBeenCalledOnce();
  });
});

describe('frontend RUM can never mask the error it reports', () => {
  const fetchMock = vi.fn().mockResolvedValue(new Response(null, { status: 202 }));

  function stubBeacon(implementation: (endpoint: string, blob: Blob) => boolean) {
    Object.defineProperty(window.navigator, 'sendBeacon', {
      configurable: true,
      value: implementation
    });
  }

  beforeEach(() => {
    fetchMock.mockClear();
    vi.stubGlobal('fetch', fetchMock);
    Object.defineProperty(window.navigator, 'sendBeacon', { configurable: true, value: undefined });
  });

  afterEach(() => {
    vi.restoreAllMocks();
    setRumLocationProtocolReaderForTest(null);
  });

  it('keeps the sendBeacon success path and skips the fetch fallback when accepted', () => {
    const beacon = vi.fn((_endpoint: string, _blob: Blob) => true);
    stubBeacon(beacon);

    reportFrontendError(new TypeError('boom'), 'global', 'app');

    expect(beacon).toHaveBeenCalledOnce();
    const [endpoint, blob] = beacon.mock.calls[0];
    expect(endpoint).toBe('/api/public/v1/telemetry/rum');
    expect(blob).toBeInstanceOf(Blob);
    expect(blob.type).toBe('application/json');
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('skips telemetry on non-HTTP(S) application schemes without any transport call', () => {
    // The WK host serves the UI from capacitor://localhost: sendBeacon there
    // throws "Beacons can only be sent over HTTP(S)" and there is no fetch
    // backend either — the fix is to skip, never to fake a transport.
    // (jsdom's location is sealed, so the scheme is injected through the
    // module's test-only reader seam.)
    const beacon = vi.fn(() => true);
    stubBeacon(beacon);
    setRumLocationProtocolReaderForTest(() => 'capacitor:');
    try {
      reportFrontendError(new Error('original'), 'root', 'app');
      expect(beacon).not.toHaveBeenCalled();
      expect(fetchMock).not.toHaveBeenCalled();
    } finally {
      setRumLocationProtocolReaderForTest(null);
    }
  });

  it('never lets a synchronously throwing sendBeacon escape into the app', () => {
    stubBeacon(() => {
      throw new TypeError('Beacons can only be sent over HTTP(S)');
    });

    expect(() => reportFrontendError(new Error('original'), 'root', 'app')).not.toThrow();
  });

  it('never lets a synchronously throwing fetch escape into the app', () => {
    fetchMock.mockImplementationOnce(() => {
      throw new TypeError('fetch is not available');
    });

    expect(() => reportFrontendError(new Error('original'), 'root', 'app')).not.toThrow();
  });

  it('never lets an async fetch rejection escape into the app', async () => {
    fetchMock.mockRejectedValueOnce(new TypeError('network gone'));

    expect(() => reportFrontendError(new Error('original'), 'root', 'app')).not.toThrow();
    // Let the rejection reach the attached catch handler inside this test.
    await Promise.resolve();
    await Promise.resolve();
  });

  it('reports hostile error shapes safely instead of masking the original error', () => {
    const hostile = Object.create(Error.prototype, {
      name: {
        get() {
          throw new Error('name getter');
        }
      },
      message: {
        get() {
          throw new Error('message getter');
        }
      },
      stack: {
        get() {
          throw new Error('stack getter');
        }
      }
    });

    expect(() => reportFrontendError(hostile, 'react_recoverable', 'app')).not.toThrow();

    expect(fetchMock).toHaveBeenCalledOnce();
    const body = JSON.parse(String(fetchMock.mock.calls[0]?.[1]?.body));
    expect(body.name).toBe('Error');
    expect(body.fingerprint).toMatch(/^[a-f0-9]{8}$/);
    // The throwing getters' texts never enter the payload either.
    expect(String(fetchMock.mock.calls[0]?.[1]?.body)).not.toContain('getter');
  });
});
