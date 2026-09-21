import { onCLS, onFCP, onINP, onLCP, onTTFB, type Metric } from 'web-vitals';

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
  const identity = errorIdentity(error);
  sendRUM({
    app,
    kind: 'error',
    name: identity.name,
    source,
    fingerprint: fingerprint(identity.fingerprintSource),
    release: ''
  });
}

function sendRUM(payload: RUMPayload): void {
  if (typeof window === 'undefined') return;
  const body = JSON.stringify(payload);
  const endpoint = rumEndpoint();
  if (typeof navigator.sendBeacon === 'function') {
    const accepted = navigator.sendBeacon(endpoint, new Blob([body], { type: 'application/json' }));
    if (accepted) return;
  }
  void fetch(endpoint, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body,
    credentials: 'omit',
    keepalive: true
  }).catch(() => undefined);
}

function rumEndpoint(): string {
  return '/api/public/v1/telemetry/rum';
}

function isWebVitalName(name: string): name is WebVitalName {
  return name === 'CLS' || name === 'INP' || name === 'LCP' || name === 'FCP' || name === 'TTFB';
}

function errorIdentity(error: unknown): { name: string; fingerprintSource: string } {
  if (error instanceof Error) {
    const name = normalizedErrorName(error.name, error.message);
    return { name, fingerprintSource: `${name}\n${error.message}\n${error.stack ?? ''}` };
  }
  const description = typeof error === 'string' ? error : Object.prototype.toString.call(error);
  return { name: 'Error', fingerprintSource: `Error\n${description}` };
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
