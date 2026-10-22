/**
 * Bypass matcher adapted from DeepSeek Harness http-proxy/policy.ts
 * revision 5badb15009ae1756c3afe0ae0cef1faafc290ccc.
 * MIT License
 *
 * Copyright (c) 2026 DeepSeek
 *
 * Permission is hereby granted, free of charge, to any person obtaining a copy
 * of this software and associated documentation files (the "Software"), to deal
 * in the Software without restriction, including without limitation the rights
 * to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
 * copies of the Software, and to permit persons to whom the Software is
 * furnished to do so, subject to the following conditions:
 *
 * The above copyright notice and this permission notice shall be included in all
 * copies or substantial portions of the Software.
 *
 * THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
 * IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
 * FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
 * AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
 * LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
 * OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
 * SOFTWARE.
 */
import { getProxyForUrl } from 'proxy-from-env';
import { WebSearchError } from './types.js';

export interface WebProxyOptions {
  /** Trusted desktop host only. Never populated from request/project data. */
  systemProxy?: (url: string) => Promise<string | null>;
  proxyMode?: 'auto' | 'direct' | 'proxy' | undefined;
  proxyUrl?: string | undefined;
  /** Additional bypass destinations, merged with NO_PROXY. */
  noProxy?: string | undefined;
}

/** Explicit config and environment routing precede OS discovery. Abort bounds host/PAC waits. */
export async function resolveWebProxyForUrl(
  url: URL,
  options: WebProxyOptions,
  signal: AbortSignal
): Promise<string | undefined> {
  signal.throwIfAborted();
  const configured = webProxyForUrl(url, options);
  if (
    configured ||
    options.proxyMode === 'direct' ||
    options.proxyUrl ||
    !options.systemProxy ||
    bypassesProxy(options.noProxy ?? '', url)
  )
    return configured;
  // Existing environment proxy routing (including its bypass) remains authoritative.
  const protocol = url.protocol.slice(0, -1);
  const env = (name: string) => process.env[name.toLowerCase()] || process.env[name.toUpperCase()];
  if (env(`${protocol}_proxy`) || env('all_proxy') || bypassesProxy(env('no_proxy') || '', url))
    return undefined;
  const proxy = await new Promise<string | null>((resolve, reject) => {
    const abort = () => reject(signal.reason);
    signal.addEventListener('abort', abort, { once: true });
    Promise.resolve()
      .then(() => {
        signal.throwIfAborted();
        return options.systemProxy!(url.href);
      })
      .then(resolve, reject)
      .finally(() => signal.removeEventListener('abort', abort));
    if (signal.aborted) abort();
  });
  signal.throwIfAborted();
  if (proxy === null) return undefined;
  // The host route must be credential-free and use the same supported transport protocols.
  const parsed = URL.parse(proxy);
  if (!parsed || parsed.username || parsed.password)
    throw new WebSearchError('unavailable', 'proxy_configuration_invalid');
  return webProxyForUrl(url, { proxyMode: 'proxy', proxyUrl: proxy });
}

function splitHostPort(entry: string): { host: string; port?: string } {
  if (entry.startsWith('[')) {
    const close = entry.indexOf(']');
    if (close !== -1) {
      const rest = entry.slice(close + 1);
      const host = entry.slice(1, close);
      return rest.startsWith(':') ? { host, port: rest.slice(1) } : { host };
    }
  }
  const colon = entry.indexOf(':');
  if (colon !== -1 && entry.indexOf(':', colon + 1) === -1) {
    return { host: entry.slice(0, colon), port: entry.slice(colon + 1) };
  }
  return { host: entry };
}

export function bypassesProxy(noProxy: string, url: URL): boolean {
  // `URL.hostname` keeps the brackets around an IPv6 literal, while a bypass entry may be written
  // either way, so both sides are unbracketed before they are compared.
  const host = url.hostname
    .replace(/^\[|\]$/g, '')
    .replace(/\.$/, '')
    .toLowerCase();
  const port = url.port !== '' ? url.port : url.protocol === 'https:' ? '443' : '80';
  for (const raw of noProxy.split(/[,\s]+/)) {
    const entry = raw.trim().toLowerCase();
    if (entry === '') continue;
    if (entry === '*') return true;
    const split = splitHostPort(entry);
    if (split.port !== undefined && split.port !== port) continue;
    const candidate = split.host.replace(/^\*?\./, '').replace(/\.$/, '');
    if (candidate === '') continue;
    if (host === candidate || host.endsWith(`.${candidate}`)) return true;
  }
  return false;
}

/** One route decision per redirect hop; never mutate process-wide proxy variables. */
export function webProxyForUrl(url: URL, options: WebProxyOptions): string | undefined {
  if (options.proxyMode === 'direct') return undefined;
  if (options.proxyMode === 'proxy' && !options.proxyUrl)
    throw new WebSearchError('unavailable', 'proxy_configuration_invalid');
  // Bypass for explicit proxies comes from deployment configuration only.
  // Ambient http_proxy/no_proxy still matter when NO explicit proxy is set —
  // that discovery (and its own no_proxy handling) lives inside proxy-from-env
  // below, never as a bypass channel over an operator-configured proxy.
  const bypass = options.noProxy || '';
  if (bypassesProxy(bypass, url)) return undefined;
  const candidate = options.proxyUrl ?? (getProxyForUrl(url.href) || undefined);
  if (!candidate) return undefined;
  const parsed = URL.parse(candidate);
  if (
    !parsed ||
    !['http:', 'https:'].includes(parsed.protocol) ||
    parsed.hash ||
    (parsed.pathname !== '/' && parsed.pathname !== '') ||
    parsed.search
  )
    throw new WebSearchError('unavailable', 'proxy_configuration_invalid');
  return candidate;
}
