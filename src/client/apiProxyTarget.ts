const defaultApiProxyTarget = 'http://localhost:8080';

interface ProxyResponseLike {
  headers: Record<string, string | string[] | undefined>;
}

interface ProxyServerLike {
  on(event: 'proxyRes', listener: (response: ProxyResponseLike) => void): void;
}

export function allowHttpDevelopmentSessionCookies(proxy: ProxyServerLike): void {
  proxy.on('proxyRes', (response) => {
    // Development origins and proxy targets are frequently restarted or
    // changed. Never let browsers retain an old redirect or session-scoped API
    // response across those topology changes.
    response.headers['cache-control'] = 'no-store';
    const cookies = response.headers['set-cookie'];
    if (!Array.isArray(cookies)) return;
    response.headers['set-cookie'] = cookies.map((cookie) =>
      cookie.replace(/;\s*Secure(?=;|$)/gi, '')
    );
  });
}

export function resolveApiProxyTarget(configuredTarget?: string): string {
  const target = (configuredTarget || defaultApiProxyTarget).trim();
  let parsed: URL;
  try {
    parsed = new URL(target);
  } catch {
    throw new Error('API proxy target must be an absolute HTTP(S) URL');
  }
  if ((parsed.protocol !== 'http:' && parsed.protocol !== 'https:') || !parsed.host) {
    throw new Error('API proxy target must be an absolute HTTP(S) URL');
  }
  return target.replace(/\/$/, '');
}
