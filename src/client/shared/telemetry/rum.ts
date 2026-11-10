import { onCLS, onFCP, onINP, onLCP, onTTFB, type Metric } from 'web-vitals';
import { validProductMetric, type ProductMetricName } from '@keeco/contracts';

export type FrontendApp = 'admin' | 'app';
export type FrontendErrorSource =
  | 'global'
  | 'unhandled_rejection'
  | 'page_boundary'
  | 'route_boundary'
  | 'react_recoverable'
  | 'root';
type WebVitalName = 'CLS' | 'INP' | 'LCP' | 'FCP' | 'TTFB';

type RUMPayload =
  | { app: 'app'; kind: 'product_metric'; name: ProductMetricName; value: number; release: string }
  | {
      app: FrontendApp;
      kind: 'web_vital';
      name: WebVitalName;
      rating: 'good' | 'needs-improvement' | 'poor';
      value: number;
      release: string;
    }
  | {
      app: FrontendApp;
      kind: 'error';
      name: string;
      source: FrontendErrorSource;
      fingerprint: string;
      release: string;
    };

const initializedApps = new Set<FrontendApp>();
let activeApp: FrontendApp | null = null;

/** Fixed names and numeric samples only: never send identity or business content. */
export function reportProductMetric(name: ProductMetricName, value: number): void {
  if (validProductMetric(name, value))
    sendRUM({ app: 'app', kind: 'product_metric', name, value, release: '' });
}

const defaultLocationProtocolReader = (): string => {
  if (typeof window === 'undefined') return '';
  return window.location.protocol;
};

let readLocationProtocol = defaultLocationProtocolReader;

/**
 * Test-only scheme injection: jsdom's window.location is sealed
 * (non-configurable), so scheme-dependent transport behavior cannot be
 * exercised by mocking location itself. `null` restores the real reader.
 */
export function setRumLocationProtocolReaderForTest(reader: (() => string) | null): void {
  readLocationProtocol = reader ?? defaultLocationProtocolReader;
}

export function initFrontendTelemetry(app: FrontendApp): void {
  activeApp = app;
  if (initializedApps.has(app) || typeof window === 'undefined') return;
  initializedApps.add(app);

  const reportMetric = (metric: Metric) => {
    if (!isWebVitalName(metric.name) || !Number.isFinite(metric.value) || metric.value < 0) return;
    sendRUM({
      app,
      kind: 'web_vital',
      name: metric.name,
      rating: metric.rating,
      value: metric.value,
      release: ''
    });
  };
  onCLS(reportMetric);
  onINP(reportMetric);
  onLCP(reportMetric);
  onFCP(reportMetric);
  onTTFB(reportMetric);

  window.addEventListener('error', (event) => {
    reportFrontendError(event.error ?? event.message, 'global', app);
  });
  window.addEventListener('unhandledrejection', (event) => {
    reportFrontendError(event.reason, 'unhandled_rejection', app);
  });
}

export function reportFrontendError(
  error: unknown,
  source: FrontendErrorSource,
  app: FrontendApp | null = activeApp
): void {
  if (!app) return;
  // Best-effort ONLY: this runs inside the global error paths (including
  // React's onUncaughtError), so a hostile error shape (throwing getters on
  // name/message/stack) or any transport failure must NEVER turn the
  // reporter into a NEW error that masks the original one.
  try {
    const identity = errorIdentity(error);
    sendRUM({
      app,
      kind: 'error',
      name: identity.name,
      source,
      fingerprint: fingerprint(identity.fingerprintSource),
      release: ''
    });
  } catch {
    // Deliberately swallowed: telemetry is never allowed to become the error.
  }
}

function sendRUM(payload: RUMPayload): void {
  if (typeof window === 'undefined') return;
  // Every transport step is synchronous until fetch's promise: a throw here
  // (e.g. sendBeacon's "Beacons can only be sent over HTTP(S)" on custom
  // application schemes) would escape straight into the caller — for
  // reportFrontendError that caller is the error handler itself.
  try {
    // Custom application schemes (capacitor://localhost and friends) have no
    // HTTP(S) telemetry transport: skip rather than fake a backend or add a
    // generic native HTTP path. http(s) pages keep the existing transport.
    const protocol = readLocationProtocol();
    if (protocol !== 'http:' && protocol !== 'https:') return;
    const body = JSON.stringify(payload);
    const endpoint = rumEndpoint();
    if (typeof navigator.sendBeacon === 'function') {
      const accepted = navigator.sendBeacon(
        endpoint,
        new Blob([body], { type: 'application/json' })
      );
      if (accepted) return;
    }
    void fetch(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body,
      credentials: 'omit',
      keepalive: true
    }).catch(() => undefined);
  } catch {
    // Deliberately swallowed: see above.
  }
}

function rumEndpoint(): string {
  return '/api/public/v1/telemetry/rum';
}

function isWebVitalName(name: string): name is WebVitalName {
  return name === 'CLS' || name === 'INP' || name === 'LCP' || name === 'FCP' || name === 'TTFB';
}

function errorIdentity(error: unknown): { name: string; fingerprintSource: string } {
  if (error instanceof Error) {
    // Hostile subclasses may define throwing getters; read each field
    // defensively so identity extraction cannot throw.
    const message = safeErrorString(() => error.message);
    const rawName = safeErrorString(() => error.name);
    const stack = safeErrorString(() => error.stack);
    const name = normalizedErrorName(rawName, message);
    return { name, fingerprintSource: `${name}\n${message}\n${stack}` };
  }
  const description = typeof error === 'string' ? error : Object.prototype.toString.call(error);
  return { name: 'Error', fingerprintSource: `Error\n${description}` };
}

/** Reads one Error string field defensively — a throwing getter yields ''. */
function safeErrorString(read: () => unknown): string {
  try {
    const value = read();
    return typeof value === 'string' ? value : '';
  } catch {
    return '';
  }
}

function normalizedErrorName(name: string, message: string): string {
  if (/dynamically imported module|module script|failed to fetch/i.test(message)) {
    return 'ChunkLoadError';
  }
  return [
    'Error',
    'TypeError',
    'RangeError',
    'ReferenceError',
    'SyntaxError',
    'URIError',
    'AggregateError'
  ].includes(name)
    ? name
    : 'Error';
}

function fingerprint(value: string): string {
  let hash = 0x811c9dc5;
  for (let index = 0; index < value.length; index += 1) {
    hash ^= value.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(16).padStart(8, '0');
}
