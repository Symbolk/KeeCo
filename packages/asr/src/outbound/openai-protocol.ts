import type { AsrEvent } from '../types.js';
import { AsrProviderError, firstNonEmpty } from './queue.js';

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
