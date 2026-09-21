import WebSocket from 'ws';
import type { AsrEvent, AsrStreamClient } from '../types.js';
import { AsrEventQueue, AsrProviderError, firstNonEmpty } from './queue.js';

/**
 * OpenAI-compatible realtime transcription adapter (P15 batch 4), ported
 * from the legacy Go `asr/integration/outbound/openai_compatible.go`. The
 * target is any WebSocket endpoint speaking the OpenAI Realtime
 * transcription protocol:
 *
 *   - Handshake: Authorization: Bearer <apiKey>, OpenAI-Beta: realtime=v1;
 *     optional model / language query parameters appended from the config.
 *   - Audio: {"type":"input_audio_buffer.append","audio":"<base64 PCM>"}.
 *   - End of audio: {"type":"input_audio_buffer.commit"}.
 *   - Results: transcription deltas map to partial events; completed
 *     transcripts map to final events; "error" events map to error events.
 *
 * Because the endpoint is configurable, event names are matched by suffix
 * family rather than an exhaustive list — any type ending in
 * ".delta"/"partial" is a partial, and ".done"/".completed"/"final" is a
 * final.
 */

const DIAL_TIMEOUT_MS = 15_000;
const WRITE_TIMEOUT_MS = 15_000;
const READ_IDLE_MS = 5 * 60_000;
const MAX_MESSAGE_BYTES = 1 << 20;

/** Legacy ParseOpenAICompatibleMessage: [event, meaningful]. */
export function parseOpenAICompatibleMessage(data: string): [AsrEvent | null, boolean] {
  let message: {
    type?: string;
    error?: { message?: string } | null;
    text?: string;
    transcript?: string;
    delta?: string;
  };
  try {
    message = JSON.parse(data) as typeof message;
  } catch (cause) {
    return [{ kind: 'error', cause }, true];
  }
  const eventType = (message.type ?? '').trim();
  if (eventType === '') return [null, false];
  if (eventType === 'error' || message.error != null) {
    const detail = message.error?.message ? message.error.message : 'upstream error';
    return [{ kind: 'error', cause: new AsrProviderError('openai_compatible', detail) }, true];
  }
  if (eventType.endsWith('.delta') || eventType.endsWith('.partial')) {
    return [
      { kind: 'partial', text: firstNonEmpty(message.delta, message.text, message.transcript) },
      true
    ];
  }
  if (
    eventType.endsWith('.done') ||
    eventType.endsWith('.completed') ||
    eventType.endsWith('.final')
  ) {
    return [
      { kind: 'final', text: firstNonEmpty(message.text, message.transcript, message.delta) },
      true
    ];
  }
  return [null, false];
}

class OpenAICompatibleClient implements AsrStreamClient {
  private readonly queue = new AsrEventQueue();
  private closed = false;
  private idleTimer: NodeJS.Timeout | null = null;

  constructor(private readonly socket: WebSocket) {
    socket.on('message', (raw: Buffer) => {
      if (raw.byteLength > MAX_MESSAGE_BYTES) {
        socket.close(1009, 'message too big');
        return;
      }
      const [event, meaningful] = parseOpenAICompatibleMessage(raw.toString('utf8'));
      if (meaningful && event) this.queue.push(event);
      this.resetIdle();
    });
    socket.on('error', () => this.terminate());
    socket.on('close', () => this.terminate());
    this.resetIdle();
  }

  private resetIdle(): void {
    if (this.idleTimer) clearTimeout(this.idleTimer);
    this.idleTimer = setTimeout(() => this.terminate(), READ_IDLE_MS);
    this.idleTimer.unref?.();
  }

  private terminate(): void {
    if (this.idleTimer) clearTimeout(this.idleTimer);
    this.queue.end();
    if (this.socket.readyState === WebSocket.OPEN) this.socket.close();
  }

  /** Legacy SendAudio: input_audio_buffer.append with base64 PCM. */
  async sendAudio(pcm: Buffer): Promise<void> {
    await this.write(
      JSON.stringify({ type: 'input_audio_buffer.append', audio: pcm.toString('base64') })
    );
  }

  /** Legacy Finish: input_audio_buffer.commit. */
  async finish(): Promise<void> {
    await this.write('{"type":"input_audio_buffer.commit"}');
  }

  events(): AsyncIterable<AsrEvent> {
    return this.queue.iterator();
  }

  async close(): Promise<void> {
    if (this.closed) return;
    this.closed = true;
    this.terminate();
  }

  private write(payload: string): Promise<void> {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(
        () => reject(new Error('asr outbound: write timed out')),
        WRITE_TIMEOUT_MS
      );
      this.socket.send(payload, (error) => {
        clearTimeout(timer);
        if (error) reject(error);
        else resolve();
      });
    });
  }
}

/** Legacy dialOpenAICompatible: baseUrl must be a ws:// or wss:// URL. */
export function dialOpenAICompatible(
  config: Readonly<Record<string, string>>
): Promise<AsrStreamClient> {
  const target = (config.baseUrl ?? '').trim();
  let parsed: URL;
  try {
    parsed = new URL(target);
  } catch {
    return Promise.reject(
      new AsrProviderError('openai_compatible', 'baseUrl must be a ws:// or wss:// URL')
    );
  }
  if (parsed.protocol !== 'ws:' && parsed.protocol !== 'wss:') {
    return Promise.reject(
      new AsrProviderError('openai_compatible', 'baseUrl must be a ws:// or wss:// URL')
    );
  }
  const model = (config.model ?? '').trim();
  if (model !== '') parsed.searchParams.set('model', model);
  const language = (config.language ?? '').trim();
  if (language !== '') parsed.searchParams.set('language', language);
  return new Promise((resolve, reject) => {
    const socket = new WebSocket(parsed.toString(), {
      handshakeTimeout: DIAL_TIMEOUT_MS,
      maxPayload: MAX_MESSAGE_BYTES,
      perMessageDeflate: false,
      headers: {
        Authorization: `Bearer ${config.apiKey ?? ''}`,
        'OpenAI-Beta': 'realtime=v1'
      }
    });
    socket.once('open', () => resolve(new OpenAICompatibleClient(socket)));
    socket.once('error', (error) => reject(error));
  });
}
