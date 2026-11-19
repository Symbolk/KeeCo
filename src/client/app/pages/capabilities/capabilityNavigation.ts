import { capabilitySections } from '../../workspace/capabilitySections';

export function capabilityMarketPath(pathname: string) {
  return pathname.replace(/^\/settings\/capabilities\//, '/market/');
}
export function capabilitySettingsHref(
  category: string,
  selection: { external?: string; tab?: string },
  returnTo?: string
) {
  const key = capabilitySections.some((item) => item.key === category && item.key !== 'protocols')
    ? category
    : 'plugins';
  const destination = safeCapabilityReturn(returnTo);
  const params = new URLSearchParams(destination?.split('?')[1]);
  ['plugin', 'installation', 'member', 'service', 'external', 'tab', 'returnTo', 'panel'].forEach(
    (key) => params.delete(key)
  );
  Object.entries(selection).forEach(([name, value]) => {
    if (value) params.set(name, value);
  });
  if (destination) params.set('returnTo', destination);
  params.set('panel', 'config');
  return `/market/${key}?${params}`;
}
export function safeCapabilityReturn(value: string | null | undefined): string | undefined {
  if (!value || !/^\/market(?:\/(?:agents|plugins|skills|mcp))?(?:\?|$)/.test(value)) return;
  return value;
}
export function capabilityDetailHref(
  category: string,
  selection: { external?: string },
  returnTo?: string | null
) {
  const saved = safeCapabilityReturn(returnTo);
  const url = new URL(saved ?? `/market/${category}`, 'http://keeco.local');
  ['app', 'installation', 'external', 'tab', 'returnTo', 'panel'].forEach((key) =>
    url.searchParams.delete(key)
  );
  Object.entries(selection).forEach(([key, value]) => {
    if (value) url.searchParams.set(key, value);
  });
  return url.pathname + url.search;
}

/** Keep saved management links, including their selected installation and return context. */
export function legacyCapabilityHref(pathname: string, search: string) {
  const path = capabilityMarketPath(pathname);
  const category = path.split('/')[2];
  const valid = capabilitySections.some(
    (item) => item.key === category && item.key !== 'protocols'
  );
  const params = new URLSearchParams(search);
  if (params.has('plugin') || params.has('external')) params.set('panel', 'config');
  else if (!params.has('view')) params.set('view', 'installed');
  return `${valid ? path : '/market/plugins'}?${params}`;
}

export function capabilityHref(
  params: URLSearchParams,
  values: Record<string, string | null>,
  pathname = '/market'
) {
  const next = new URLSearchParams(params);
  for (const [key, value] of Object.entries(values)) {
    if (value) next.set(key, value);
    else next.delete(key);
  }
  return `${pathname}${next.size ? `?${next}` : ''}`;
}
