import { ChannelError, type ChannelProvider } from './types.js';

/** Transport content, independent of a provider's card JSON. GenUI remains a
 * Session surface: the link opens its existing authenticated renderer. */
export type ChannelContent =
  | { readonly type: 'text'; readonly text: string }
  | { readonly type: 'markdown'; readonly text: string }
  | {
      readonly type: 'card';
      readonly format: 'feishu-card-2.0';
      readonly card: FeishuCardV2;
      readonly fallbackText: string;
    }
  | {
      readonly type: 'genui';
      readonly sessionId: string;
      readonly surfaceId: string;
      readonly dataRevision: number;
      readonly title: string;
      readonly summary: string;
      readonly url: string;
    };

/** Provider validates individual components; the host checks the version,
 * envelope and size, preserving newly released JSON 2.0 components. */
export interface FeishuCardV2 {
  readonly schema: '2.0';
  readonly body: {
    readonly elements: readonly Record<string, unknown>[];
    readonly [key: string]: unknown;
  };
  readonly config?: Readonly<Record<string, unknown>>;
  readonly header?: Readonly<Record<string, unknown>>;
  readonly [key: string]: unknown;
}

export function validateFeishuCardV2(value: unknown): FeishuCardV2 {
  const invalid = () =>
    new ChannelError('channel_outbound_invalid', 'Invalid Feishu JSON 2.0 card.');
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw invalid();
  const card = value as Record<string, unknown>;
  const body = card['body'] as Record<string, unknown> | undefined;
  if (
    card['schema'] !== '2.0' ||
    !body ||
    typeof body !== 'object' ||
    !Array.isArray(body['elements']) ||
    body['elements'].length === 0 ||
    body['elements'].length > 200 ||
    'elements' in card ||
    'i18n_elements' in card
  )
    throw invalid();
  const config = card['config'];
  if (
    config !== undefined &&
    (!config ||
      typeof config !== 'object' ||
      Array.isArray(config) ||
      ('update_multi' in config && config.update_multi !== true))
  )
    throw invalid();
  const stack: unknown[] = [...body['elements']];
  let visited = 0;
  while (stack.length) {
    const item = stack.pop();
    if (++visited > 10_000) throw invalid();
    if (item && typeof item === 'object') {
      if ('tag' in item && (item.tag === 'action' || item.tag === 'div')) throw invalid();
      stack.push(...Object.values(item));
    }
  }
  let serialized: string;
  try {
    serialized = JSON.stringify(card);
  } catch {
    throw invalid();
  }
  if (Buffer.byteLength(serialized) > 28_000) throw invalid();
  return JSON.parse(serialized) as FeishuCardV2;
}

export type ChannelInput =
  | { readonly type: 'text'; readonly text: string }
  | {
      readonly type: 'command';
      readonly text: string;
      readonly name: string;
      readonly arguments: string;
      readonly target?: string;
    };

/** Recognition only; a command grants no additional execution authority. */
export function parseChannelInput(text: string): ChannelInput {
  const normalized = text.trim();
  const match = /^\/([a-zA-Z][a-zA-Z0-9_-]{0,63})(?:@([a-zA-Z0-9_]{1,64}))?(?:\s+([\s\S]*))?$/.exec(
    normalized
  );
  if (!match) return { type: 'text', text: normalized };
  return {
    type: 'command',
    text: normalized,
    name: match[1]!.toLowerCase(),
    arguments: match[3]?.trim() ?? '',
    ...(match[2] ? { target: match[2] } : {})
  };
}

export interface ChannelCapabilities {
  readonly inbound: readonly ('text' | 'command')[];
  readonly outbound: readonly ChannelContent['type'][];
  readonly genui: 'link-card' | 'link-button' | 'text-link';
  /** Native actions are deliberately not advertised until bound to Session actions. */
  readonly nativeActions: false;
  readonly nativeCardFormats: readonly 'feishu-card-2.0'[];
  readonly updateCard: boolean;
}

export function channelCapabilities(provider: ChannelProvider): ChannelCapabilities {
  return {
    inbound: ['text', 'command'],
    outbound: ['text', 'markdown', 'genui', 'card'],
    genui:
      provider === 'feishu' || provider === 'wecom'
        ? 'link-card'
        : provider === 'telegram'
          ? 'link-button'
          : 'text-link',
    nativeActions: false,
    nativeCardFormats: provider === 'feishu' ? ['feishu-card-2.0'] : [],
    updateCard: provider === 'feishu'
  };
}

export function validateChannelContent(value: unknown): ChannelContent {
  const invalid = () => new ChannelError('channel_outbound_invalid', 'Invalid channel content.');
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw invalid();
  const c = value as Record<string, unknown>;
  if (c['type'] === 'card') {
    if (
      c['format'] !== 'feishu-card-2.0' ||
      typeof c['fallbackText'] !== 'string' ||
      !c['fallbackText'].trim() ||
      c['fallbackText'].length > 32 * 1024
    )
      throw invalid();
    return {
      type: 'card',
      format: c['format'],
      card: validateFeishuCardV2(c['card']),
      fallbackText: c['fallbackText']
    };
  }
  if (c['type'] === 'text' || c['type'] === 'markdown') {
    if (typeof c['text'] !== 'string' || !c['text'].trim() || c['text'].length > 32 * 1024)
      throw invalid();
    return { type: c['type'], text: c['text'] };
  }
  if (c['type'] !== 'genui') throw invalid();
  for (const key of ['sessionId', 'surfaceId', 'title', 'url']) {
    if (
      typeof c[key] !== 'string' ||
      !(c[key] as string).trim() ||
      (c[key] as string).length > 2048
    )
      throw invalid();
  }
  if (
    typeof c['summary'] !== 'string' ||
    c['summary'].length > 8000 ||
    typeof c['dataRevision'] !== 'number' ||
    !Number.isSafeInteger(c['dataRevision']) ||
    c['dataRevision'] < 0
  )
    throw invalid();
  let url: URL;
  try {
    url = new URL(c['url'] as string);
  } catch {
    throw invalid();
  }
  if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password) throw invalid();
  return {
    type: 'genui',
    sessionId: c['sessionId'] as string,
    surfaceId: c['surfaceId'] as string,
    dataRevision: c['dataRevision'],
    title: c['title'] as string,
    summary: c['summary'],
    url: url.href
  };
}

export function channelContentText(content: ChannelContent): string {
  if (content.type === 'card') return content.fallbackText;
  return content.type === 'genui'
    ? [content.title, content.summary, content.url].filter(Boolean).join('\n\n')
    : content.text;
}

// A prefix outside valid legacy inbound text avoids guessing whether old JSON
// messages are envelopes. Existing durable text rows remain readable verbatim.
const PAYLOAD_PREFIX = '\0keeco-channel:1\n';
export function encodeChannelPayload(text: string, content?: ChannelContent): Buffer {
  if (!content) return Buffer.from(text, 'utf8');
  return Buffer.from(
    PAYLOAD_PREFIX + JSON.stringify({ text, content: validateChannelContent(content) }),
    'utf8'
  );
}

export function decodeChannelPayload(payload: Buffer): { text: string; content?: ChannelContent } {
  const value = payload.toString('utf8');
  if (!value.startsWith(PAYLOAD_PREFIX)) return { text: value };
  const parsed = JSON.parse(value.slice(PAYLOAD_PREFIX.length)) as Record<string, unknown>;
  if (typeof parsed['text'] !== 'string') throw new Error('payload_unreadable');
  return { text: parsed['text'], content: validateChannelContent(parsed['content']) };
}

/** Split on code points; never cut a UTF-8 sequence or silently truncate a reply. */
export function splitChannelText(text: string, maxBytes: number): string[] {
  if (!Number.isInteger(maxBytes) || maxBytes < 4) throw new Error('invalid_request');
  const chunks: string[] = [];
  let chunk = '',
    bytes = 0;
  for (const char of text) {
    const size = Buffer.byteLength(char, 'utf8');
    if (bytes + size > maxBytes) {
      chunks.push(chunk);
      chunk = '';
      bytes = 0;
    }
    chunk += char;
    bytes += size;
  }
  if (chunk) chunks.push(chunk);
  return chunks;
}
