export type AddressSearchEngine = 'Google' | 'Bing';

export function parseBrowserUrl(address: string): URL | null {
  try {
    return new URL(address);
  } catch {
    return null;
  }
}

export function googleSearchUrl(query: string) {
  const params = new URLSearchParams({ q: query.trim() });
  return `https://www.google.com/search?${params}`;
}

/** Resolve an address-bar submission locally. Only the resulting navigation contacts a site. */
export function browserAddressTarget(
  input: string,
  engine: AddressSearchEngine = 'Google'
): { kind: 'url' | 'search'; url: string } | null {
  const text = input.trim();
  if (!text) return null;
  if (/^https?:\/\//i.test(text)) {
    return parseBrowserUrl(text) ? { kind: 'url', url: text } : null;
  }
  if (/^(?:[a-z][a-z\d+.-]*:\/\/|(?:https?|about|blob|data|file|javascript|mailto):)/i.test(text))
    return null;

  const hostAndPath = text.replace(/^\/\//, '');
  const authority = hostAndPath.split(/[/?#]/, 1)[0];
  const candidate = `https://${hostAndPath}`;
  const parsed = authority && !/\s/.test(authority) ? parseBrowserUrl(candidate) : null;
  if (parsed) {
    const { hostname } = parsed;
    if (
      hostname.includes('.') ||
      hostname.startsWith('[') ||
      hostname === 'localhost' ||
      /:\d+$/.test(authority) ||
      text.startsWith('//') ||
      (!/\s/.test(text) && hostAndPath.includes('/'))
    )
      return { kind: 'url', url: candidate };
  }
  const url =
    engine === 'Bing'
      ? 'https://www.bing.com/search?' + new URLSearchParams({ q: text })
      : googleSearchUrl(text);
  return { kind: 'search', url };
}
