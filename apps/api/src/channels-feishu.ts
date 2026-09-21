import { createHash, timingSafeEqual } from 'node:crypto';
import {
  ChannelError,
  type ChannelAdapter,
  type ChannelCredentialsReader,
  type ChannelDecodeOutcome,
  type ChannelEventHeaders,
  type InboundMessage
} from '@keeco/channels';

/**
 * Feishu channel adapter (P19 batch 34) — the first real provider adapter on
 * the ChannelRegistry seam. Lark open-platform callback contract:
 *
 *  - authenticity: sha256_hex(timestamp + nonce + encrypt_key + raw_body),
 *    compared against the X-Lark-Request-Signature header (constant-time);
 *  - url_verification: the challenge is echoed verbatim (wire:
 *    {challenge}) — this is the real console verification round trip;
 *  - im.message.receive_v1 text messages normalize into the provider-neutral
 *    InboundMessage; every other event type answers ignored, never invented.
 *
 * The encrypt key comes from the database credentials plane (0070). Zero
 * rows → channel_event_credentials (the surface maps it to 503
 * channel_event_unavailable); an ambiguous multi-tenant match throws the
 * same — a guessed credential would be a verification bypass.
 */

const FEISHU_MESSAGE_EVENT = 'im.message.receive_v1';

interface FeishuEnvelope {
  type?: unknown;
  challenge?: unknown;
  uuid?: unknown;
  event?: unknown;
}

interface FeishuMessageEvent {
  event?: {
    sender?: { sender_id?: { open_id?: unknown } };
    message?: {
      message_id?: unknown;
      chat_id?: unknown;
      message_type?: unknown;
      content?: unknown;
    };
  };
  uuid?: unknown;
}

function sha256Hex(value: string): string {
  return createHash('sha256').update(value, 'utf8').digest('hex');
}

function asText(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

function parseJson(body: Buffer): FeishuEnvelope | null {
  try {
    const parsed: unknown = JSON.parse(body.toString('utf8'));
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return null;
    return parsed as FeishuEnvelope;
  } catch {
    return null;
  }
}

function decodeMessage(envelope: FeishuEnvelope): ChannelDecodeOutcome {
  const event = envelope as FeishuMessageEvent;
  const message = event['event']?.['message'];
  if (asText(envelope['type']) !== FEISHU_MESSAGE_EVENT || message?.['message_type'] !== 'text') {
    return { ignored: 'unsupported_event' };
  }
  let text = '';
  const content = asText(message['content']);
  if (content !== '') {
    try {
      const parsed: unknown = JSON.parse(content);
      text =
        typeof parsed === 'object' && parsed !== null
          ? asText((parsed as { text?: unknown })['text'])
          : '';
    } catch {
      return { ignored: 'malformed_content' };
    }
  }
  const normalized: InboundMessage = {
    provider: 'feishu',
    accountId: asText(event['event']?.['sender']?.['sender_id']?.['open_id']),
    providerTenantId: '',
    providerEventId: asText(envelope['uuid']) || asText(message['message_id']),
    providerConversation: asText(message['chat_id']),
    providerUserId: asText(event['event']?.['sender']?.['sender_id']?.['open_id']),
    text
  };
  return { message: normalized };
}

export interface FeishuChannelAdapterOptions {
  credentials: ChannelCredentialsReader;
}

export function createFeishuChannelAdapter(options: FeishuChannelAdapterOptions): ChannelAdapter {
  const { credentials } = options;
  return {
    provider: 'feishu',
    decoder: {
      async decode(
        _hostname: string,
        headers: ChannelEventHeaders,
        body: Buffer
      ): Promise<ChannelDecodeOutcome> {
        const view = await credentials.resolve('feishu');
        if (view === null || view.encryptKey === '') {
          throw new ChannelError(
            'channel_event_credentials',
            'Feishu channel credentials are not configured.'
          );
        }
        const expected = sha256Hex(
          `${headers.timestamp}${headers.nonce}${view.encryptKey}${body.toString('utf8')}`
        );
        const offered = headers.signature.trim().toLowerCase();
        const expectedBuffer = Buffer.from(expected, 'utf8');
        const offeredBuffer = Buffer.from(offered, 'utf8');
        if (offered.length !== expected.length || !timingSafeEqual(expectedBuffer, offeredBuffer)) {
          throw new ChannelError(
            'channel_event_unauthorized',
            'Feishu event signature verification failed.'
          );
        }
        const envelope = parseJson(body);
        if (envelope === null) {
          throw new ChannelError('channel_event_unauthorized', 'Feishu event body is not JSON.');
        }
        if (asText(envelope['type']) === 'url_verification') {
          const challenge = asText(envelope['challenge']);
          if (challenge === '') return { ignored: 'empty_challenge' };
          return { challenge };
        }
        return decodeMessage(envelope);
      }
    }
  };
}
