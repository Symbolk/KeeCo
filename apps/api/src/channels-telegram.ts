import {
  ChannelError,
  type ChannelAdapter,
  type ChannelCredentialsReader,
  type ChannelDecodeOutcome,
  type ChannelEventHeaders,
  type OutboundDelivery
} from '@keeco/channels';

/**
 * Telegram bot channel adapter (P19 batch 39) — a fidelity port of the legacy
 * Go `plugins/builtin/channel/telegram` (handleDecode / handleSend). The
 * Telegram callback contract:
 *
 *  - NO authenticity check on decode: the legacy plugin verifies nothing
 *    (real deployments rely on the bot-token secret path segment, which the
 *    host webhook does not expose) — this port keeps that behavior verbatim
 *    and documents it, rather than inventing a check legacy never had;
 *  - the harness framed the update JSON base64; the host seam hands over the
 *    raw callback bytes, so the base64 layer is transport framing and drops
 *    out (the decoded bytes are identical);
 *  - update JSON: update_id + message{from{id, is_bot}, chat{id, type},
 *    text}; unparseable JSON, a non-object document (Go unmarshal error), a
 *    missing message/from/chat or a bot sender all answer
 *    ignored "unsupported_update" (a JSON `null` document unmarshals to the
 *    zero struct in Go — same ignored outcome);
 *  - binding command `/^\/start(?:@\S+)?\s+([0-9a-fA-F]{4,16})$/` is checked
 *    BEFORE the group/private policy, so a binding code works in group chats
 *    too (legacy order); it returns the legacy binding descriptor — the host
 *    surface reports it bounded (P01 gap), never acknowledged as bound;
 *  - non-private chats without a binding code answer ignored
 *    "group_requires_mention"; empty text answers ignored "empty_message";
 *  - messages: AccountID = providerTenantId = the bot token, providerEventId
 *    = update_id as a decimal string, conversation/user ids as decimal
 *    strings;
 *  - send: POST {apiBase}/bot{token}/sendMessage with JSON {chat_id, text};
 *    any transport error or status >= 300 is delivery_failed; empty
 *    text/conversation is invalid_request and never delivered.
 *
 * Credentials come from the database plane: app_id = BotToken (the legacy
 * AccountID is the bot token itself). apiBase is injectable for tests;
 * production defaults to https://api.telegram.org exactly as legacy. No new
 * migration: the existing channel_credentials columns cover the full legacy
 * credential material.
 */

const DEFAULT_API_BASE = 'https://api.telegram.org';

/** Legacy startPattern: `^/start(?:@\S+)?\s+([0-9a-fA-F]{4,16})$`. */
const BINDING_PATTERN = /^\/start(?:@\S+)?\s+([0-9a-fA-F]{4,16})$/;

const BINDING_ACKNOWLEDGE_TEXT = '绑定成功，现在可以直接发消息与我对话了。';

export interface TelegramUpdate {
  readonly updateId: number;
  readonly message: {
    readonly from: { readonly id: number; readonly isBot: boolean } | null;
    readonly chat: { readonly id: number; readonly type: string } | null;
    readonly text: string;
  } | null;
}

function int64(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

/**
 * Legacy json.Unmarshal of the update document: a type mismatch on a typed
 * field is an unmarshal error (→ invalid request), while absent fields take
 * their zero value. `null` unmarshals to the zero struct, not an error.
 */
export function parseTelegramUpdate(body: Buffer): TelegramUpdate {
  let document: unknown;
  try {
    document = JSON.parse(body.toString('utf8'));
  } catch {
    throw new ChannelError('channel_invalid', 'Telegram update body is not valid JSON.');
  }
  if (document === null) return { updateId: 0, message: null };
  if (typeof document !== 'object' || Array.isArray(document))
    throw new ChannelError('channel_invalid', 'Telegram update body is not an object.');
  const record = document as Record<string, unknown>;
  const updateId = int64(record['update_id']);
  if (updateId === null && record['update_id'] !== undefined)
    throw new ChannelError('channel_invalid', 'Telegram update_id is not an integer.');
  const rawMessage = record['message'];
  if (rawMessage === undefined || rawMessage === null)
    return { updateId: updateId ?? 0, message: null };
  if (typeof rawMessage !== 'object' || Array.isArray(rawMessage))
    throw new ChannelError('channel_invalid', 'Telegram message is not an object.');
  const messageRecord = rawMessage as Record<string, unknown>;
  const rawFrom = messageRecord['from'];
  let from: { id: number; isBot: boolean } | null = null;
  if (rawFrom !== undefined && rawFrom !== null) {
    if (typeof rawFrom !== 'object' || Array.isArray(rawFrom))
      throw new ChannelError('channel_invalid', 'Telegram message from is not an object.');
    const fromRecord = rawFrom as Record<string, unknown>;
    const id = int64(fromRecord['id']);
    if (id === null)
      throw new ChannelError('channel_invalid', 'Telegram message from id is not an integer.');
    from = { id, isBot: fromRecord['is_bot'] === true };
  }
  const rawChat = messageRecord['chat'];
  let chat: { id: number; type: string } | null;
  chat = null;
  if (rawChat !== undefined && rawChat !== null) {
    if (typeof rawChat !== 'object' || Array.isArray(rawChat))
      throw new ChannelError('channel_invalid', 'Telegram message chat is not an object.');
    const chatRecord = rawChat as Record<string, unknown>;
    const id = int64(chatRecord['id']);
    if (id === null)
      throw new ChannelError('channel_invalid', 'Telegram message chat id is not an integer.');
    chat = { id, type: typeof chatRecord['type'] === 'string' ? chatRecord['type'] : '' };
  }
  const text = typeof messageRecord['text'] === 'string' ? messageRecord['text'] : '';
  return { updateId: updateId ?? 0, message: { from, chat, text } };
}

/** Legacy handleDecode: update → ignored / binding / message. */
export function decodeTelegramEvent(botToken: string, body: Buffer): ChannelDecodeOutcome {
  if (body.length === 0)
    throw new ChannelError('channel_invalid', 'Telegram update body is empty.');
  const update = parseTelegramUpdate(body);
  const message = update.message;
  if (message === null || message.from === null || message.from.isBot || message.chat === null)
    return { ignored: 'unsupported_update' };
  const userId = String(message.from.id);
  const conversation = String(message.chat.id);
  const text = message.text.trim();
  const account = botToken.trim();
  const match = BINDING_PATTERN.exec(text);
  if (match !== null)
    return {
      binding: {
        providerUserId: userId,
        providerTenantId: 'telegram',
        code: match[1]!,
        acknowledgeText: BINDING_ACKNOWLEDGE_TEXT,
        providerConversation: conversation
      }
    };
  if (message.chat.type !== 'private') return { ignored: 'group_requires_mention' };
  if (text === '') return { ignored: 'empty_message' };
  return {
    message: {
      provider: 'telegram',
      accountId: account,
      providerTenantId: 'telegram',
      providerEventId: String(update.updateId),
      providerConversation: conversation,
      providerUserId: userId,
      text
    }
  };
}

/** Legacy handleSend: bot{token}/sendMessage, {chat_id, text}, >=300 fails. */
export async function sendTelegramMessage(
  botToken: string,
  delivery: Pick<OutboundDelivery, 'providerConversation' | 'text'>,
  apiBase: string = DEFAULT_API_BASE
): Promise<void> {
  const chatId = delivery.providerConversation.trim();
  const text = delivery.text.trim();
  if (text === '' || chatId === '') throw new Error('invalid_request');
  const token = botToken.trim();
  const base = apiBase.trim() === '' ? DEFAULT_API_BASE : apiBase.trim();
  let response: Response;
  try {
    response = await fetch(`${base}/bot${token}/sendMessage`, {
      signal: AbortSignal.timeout(30_000),
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ chat_id: chatId, text })
    });
  } catch {
    throw new Error('delivery_failed');
  }
  if (response.status >= 300) throw new Error('delivery_failed');
}

export interface TelegramChannelAdapterOptions {
  credentials: ChannelCredentialsReader;
  /** Test seam: overrides the legacy default https://api.telegram.org. */
  apiBase?: string;
}

export function createTelegramChannelAdapter(
  options: TelegramChannelAdapterOptions
): ChannelAdapter {
  const { credentials } = options;
  const apiBase = options.apiBase ?? DEFAULT_API_BASE;
  const resolve = async (): Promise<string> => {
    const view = await credentials.resolve('telegram');
    if (view === null)
      throw new ChannelError(
        'channel_event_credentials',
        'Telegram channel credentials are not configured.'
      );
    // The bot token is the account identity: an empty one makes attribution
    // impossible (legacy falls back to the invoke accountId; the host seam
    // has no per-request account, so it fails closed instead).
    if (view.appId.trim() === '')
      throw new ChannelError(
        'channel_event_credentials',
        'Telegram channel credentials carry no bot token.'
      );
    return view.appId;
  };
  const decoder: {
    decode(
      hostname: string,
      headers: ChannelEventHeaders,
      body: Buffer
    ): Promise<ChannelDecodeOutcome>;
  } = {
    async decode(_hostname: string, _headers: ChannelEventHeaders, body: Buffer) {
      return decodeTelegramEvent(await resolve(), body);
    }
    // No verifier: the legacy plugin has no URL-verification surface, so the
    // admin-console echo route stays 404 channel_not_registered for
    // telegram — registering a fake verifier would widen the admitted set.
  };
  return {
    provider: 'telegram',
    decoder,
    sender: {
      async send(delivery: OutboundDelivery): Promise<void> {
        return sendTelegramMessage(await resolve(), delivery, apiBase);
      }
    }
  };
}
