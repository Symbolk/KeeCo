import type { ProviderKind, SearchResult } from './types.js';
import { WebSearchError } from './types.js';
import { redact } from './security.js';
import { SaxesParser } from 'saxes';

function rssResults(body: Buffer): Record<string, unknown> {
  const results: Record<string, string>[] = [];
  const parser = new SaxesParser();
  const path: string[] = [];
  let item: Record<string, string> | null = null;
  let rss = false;
  parser.on('doctype', () => {
    throw new WebSearchError('upstream_error');
  });
  parser.on('opentag', (tag) => {
    path.push(tag.name);
    if (path.length === 1) rss = tag.name === 'rss';
    if (path.join('/') === 'rss/channel/item') item = {};
  });
  const text = (value: string) => {
    const field = path.at(-1);
    if (item && path.length === 4 && field && ['title', 'link', 'description'].includes(field))
      item[field] = (item[field] ?? '') + value;
  };
  parser.on('text', text);
  parser.on('cdata', text);
  parser.on('closetag', () => {
    if (path.join('/') === 'rss/channel/item' && item) {
      results.push({
        title: item['title'] ?? '',
        link: item['link'] ?? '',
        snippet: item['description'] ?? ''
      });
      item = null;
    }
    path.pop();
  });
  try {
    parser.write(body.toString('utf8')).close();
  } catch {
    throw new WebSearchError('upstream_error');
  }
  if (!rss) throw new WebSearchError('upstream_error');
  return { organic_results: results };
}
function object(value: unknown): Record<string, unknown> | null {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}
function text(value: unknown): string {
  return typeof value === 'string' ? value.trim() : '';
}
/**
 * Trivially reversible spellings of one known secret that survive JSON.parse and would
 * survive our own JSON.stringify: raw, `\uXXXX` (as left by a double-escaping peer),
 * percent-encoding and numeric HTML entities. Bounded list; not arbitrary steganography.
 */
export function secretSpellings(secret: string): string[] {
  if (!secret) return [];
  const units = Array.from({ length: secret.length }, (_, index) => secret.charCodeAt(index));
  const points = [...secret].map((char) => char.codePointAt(0)!);
  const hex = (value: number, upper: boolean, width: number): string => {
    const digits = value.toString(16).padStart(width, '0');
    return upper ? digits.toUpperCase() : digits;
  };
  const percent = encodeURIComponent(secret);
  const forms = new Set<string>([
    secret,
    units.map((unit) => `\\u${hex(unit, false, 4)}`).join(''),
    units.map((unit) => `\\u${hex(unit, true, 4)}`).join(''),
    percent,
    percent.replace(/%[0-9A-F]{2}/g, (match) => match.toLowerCase()),
    points.map((point) => `&#${point};`).join(''),
    points.map((point) => `&#x${hex(point, false, 1)};`).join(''),
    points.map((point) => `&#x${hex(point, true, 1)};`).join('')
  ]);
  return [...forms].sort((a, b) => b.length - a.length);
}
function codePoint(value: number): string {
  return Number.isInteger(value) && value >= 0 && value <= 0x10ffff
    ? String.fromCodePoint(value)
    : '\ufffd';
}
/**
 * Decoded views of one published string: `\uXXXX` in any hex case, numeric HTML
 * entities and lenient percent-decoding (runs of `%XX` become UTF-8, invalid runs
 * are not fatal), layered up to three rounds. Linear in the input; every view is
 * checked against the raw secret so per-character case or encoding mixes cannot
 * dodge the fixed spelling list.
 */
export function decodedViews(value: string): string[] {
  const views = [value];
  let current = value;
  for (let round = 0; round < 3; round += 1) {
    const next = current
      .replace(/\\u([0-9a-f]{4})/gi, (_match, hex: string) =>
        String.fromCharCode(parseInt(hex, 16))
      )
      .replace(/&#x([0-9a-f]{1,6});/gi, (_match, hex: string) => codePoint(parseInt(hex, 16)))
      .replace(/&#(\d{1,7});/g, (_match, decimal: string) => codePoint(Number(decimal)))
      .replace(/(?:%[0-9a-f]{2})+/gi, (run) =>
        Buffer.from(run.replaceAll('%', ''), 'hex').toString()
      );
    if (next === current) break;
    views.push(next);
    current = next;
  }
  return views;
}
/** Bounded by transport bytes, output count and iterative topic traversal (no recursive stack growth). */
export function parseSearchResults(
  kind: ProviderKind,
  body: Buffer,
  query: string,
  max: number,
  sensitiveValues: readonly string[] = []
): SearchResult[] {
  let payload: Record<string, unknown> | null;
  try {
    payload = kind === 'bing' ? rssResults(body) : object(JSON.parse(body.toString('utf8')));
  } catch {
    throw new WebSearchError('upstream_error');
  }
  if (!payload || (typeof payload['error'] === 'string' && payload['error']))
    throw new WebSearchError('upstream_error');
  // Applied to decoded strings, so wire-level escapes cannot hide a spelling from the check.
  const secrets = sensitiveValues.filter(Boolean);
  const spellings = secrets.flatMap(secretSpellings).sort((a, b) => b.length - a.length);
  // Any decoded view still containing the raw secret: the whole field is withheld.
  const exposes = (value: string): boolean =>
    secrets.length > 0 &&
    decodedViews(value).some((view) => secrets.some((secret) => view.includes(secret)));
  const conceal = (value: string): string => {
    const replaced = spellings.reduce((text, form) => text.split(form).join('[REDACTED]'), value);
    return exposes(replaced) ? '[REDACTED]' : replaced;
  };
  const safeLink = (value: string): string => {
    let decoded = value;
    try {
      decoded = decodeURIComponent(value);
    } catch {
      /* malformed encoding is checked by URL parsing */
    }
    return spellings.some((form) => value.includes(form) || decoded.includes(form)) ||
      exposes(value) ||
      exposes(decoded)
      ? ''
      : value;
  };
  const results: SearchResult[] = [];
  const append = (title: unknown, url: unknown, snippet: unknown): void => {
    if (results.length >= max) return;
    const link = safeLink(text(url));
    const heading = conceal(text(title));
    if (!link && !heading) return;
    if (link) {
      try {
        const parsed = new URL(link);
        if (!['http:', 'https:'].includes(parsed.protocol) || parsed.username || parsed.password)
          return;
      } catch {
        return;
      }
    }
    results.push({
      title: redact(heading || link).slice(0, 8192),
      url: link,
      ...(text(snippet) ? { snippet: redact(conceal(text(snippet))) } : {})
    });
  };
  if (kind === 'serpapi' || kind === 'bing') {
    if (payload['organic_results'] !== undefined && !Array.isArray(payload['organic_results']))
      throw new WebSearchError('upstream_error');
    for (const item of (payload['organic_results'] ?? []) as unknown[]) {
      const hit = object(item);
      if (hit) append(hit['title'], hit['link'], hit['snippet']);
    }
  } else {
    if (text(payload['AbstractURL']) || text(payload['AbstractText']) || text(payload['Abstract']))
      append(
        text(payload['Heading']) || query,
        payload['AbstractURL'],
        text(payload['AbstractText']) || payload['Abstract']
      );
    for (const item of Array.isArray(payload['Results']) ? payload['Results'] : []) {
      const hit = object(item);
      if (hit) append(hit['Text'], hit['FirstURL'] ?? hit['First'], hit['Text']);
    }
    const topics: unknown[] = Array.isArray(payload['RelatedTopics'])
      ? [...payload['RelatedTopics']].reverse()
      : [];
    let inspected = 0;
    while (topics.length && results.length < max && inspected++ < 20000) {
      const hit = object(topics.pop());
      if (!hit) continue;
      if (Array.isArray(hit['Topics'])) {
        const nested = hit['Topics'];
        for (let index = Math.min(nested.length, 20000) - 1; index >= 0; index -= 1)
          topics.push(nested[index]);
      } else append(hit['Text'], hit['FirstURL'] ?? hit['First'], hit['Text']);
    }
  }
  return results;
}
