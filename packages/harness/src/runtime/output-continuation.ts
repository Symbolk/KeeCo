import type { Agent } from './agent.js';
import type { SessionEvent } from './session.js';
import { lastAssistantStreamChunk } from './models.js';
import { createUserMessage, type RequestMessage } from './types.js';

export class OutputContinuationStalledError extends Error {
  constructor() {
    super('model_output_continuation_stalled');
  }
}

/** Accepted input is not consumed input. Reconstruct the durable claim order,
 * ignoring repeated claims on resume and canceled/maintenance queue moves. */
function continuationHistory(events: readonly SessionEvent[]) {
  const queues: Record<string, RequestMessage[]> = { 'next-step': [], 'next-turn': [] };
  const claimed = new Set<string>();
  const origins = new Map<string, number>();
  const messages: RequestMessage[] = [];
  let inTurn = false;
  for (const event of events) {
    if (event.type === 'turn/start') inTurn = true;
    if (event.type === 'turn/end') inTurn = false;
    if (event.type === 'agent/inbox/spliced') {
      const { target, start, removedCount, inserted, outcome } = event.data;
      const removed = queues[target]!.splice(start, removedCount ?? 0, ...inserted);
      if (inTurn && outcome !== 'canceled')
        for (const message of removed)
          if (message.source?.kind === 'user' && message.id) claimed.add(message.id);
    }
    if (event.type === 'user/message') messages.push(event.data);
    if (event.type === 'tool/result') messages.push(event.data.message);
    if (event.type === 'assistant/message') {
      messages.push(event.data.message);
      origins.set(event.data.message.id, claimed.size);
    }
  }
  return {
    revision: claimed.size,
    origins,
    messages: messages.filter(
      (message) => message.source?.kind !== 'user' || (message.id && claimed.has(message.id))
    )
  };
}

/** Follow only links produced for the same consumed user instructions. */
function precedingSegments(history: ReturnType<typeof continuationHistory>): RequestMessage[] {
  const { messages, origins, revision } = history;
  const segments: RequestMessage[] = [];
  let before = messages.length;
  while (before > 0) {
    const index = messages.findLastIndex(
      (message, index) =>
        index < before &&
        (message.role === 'assistant' ||
          message.role === 'tool' ||
          (message.role === 'user' && message.source?.kind === 'output-continuation'))
    );
    const notice = messages[index];
    if (notice?.source?.kind !== 'output-continuation') break;
    const after = notice.source.afterMessageId;
    const prior = messages.findLastIndex((message, i) => i < index && message.id === after);
    const segment = messages[prior];
    if (segment?.role !== 'assistant' || origins.get(after) !== revision) break;
    segments.unshift(segment);
    before = prior;
  }
  return segments;
}

export function outputContinuationPrefix(events: readonly SessionEvent[]): string {
  return precedingSegments(continuationHistory(events))
    .flatMap((message) => message.content)
    .filter((block) => block.type === 'text')
    .map((block) => block.text)
    .join('');
}

/** Durable and idempotent across the assistant-write / inbox-write crash gap.
 * Call only after receipt validation on recovery, before resuming the driver. */
export function ensureOutputContinuation(
  agent: Pick<Agent, 'session' | 'inbox'>,
  signal: AbortSignal
): void {
  signal.throwIfAborted();
  const events = agent.session.workingEvents();
  const assistant = events.findLast((event) => event.type === 'assistant/message');
  if (
    !assistant ||
    assistant.type !== 'assistant/message' ||
    assistant.data.interrupted ||
    lastAssistantStreamChunk(assistant.data.stream, 'finish')?.reason.kind !== 'max-tokens'
  )
    return;
  const prior = precedingSegments(
    continuationHistory(events.filter((event) => event.seq < assistant.seq))
  );
  const text = (message: RequestMessage) =>
    message.content
      .filter((block) => block.type === 'text')
      .map((block) => block.text)
      .join('');
  // Bound runaway providers without confusing a request allowance with usage.
  // Two repeated empty/tool-only truncations are stalled too: no arguments
  // or text made progress across those requests.
  if (
    prior.length >= 16 ||
    (prior.length >= 2 &&
      prior.slice(-2).every((message) => text(message) === text(assistant.data.message)))
  )
    throw new OutputContinuationStalledError();
  const existing = events.find(
    (event) =>
      event.type === 'user/message' &&
      event.data.source.kind === 'output-continuation' &&
      event.data.source.afterMessageId === assistant.data.message.id
  );
  const message =
    existing?.type === 'user/message'
      ? existing.data
      : createUserMessage({
          source: { kind: 'output-continuation', afterMessageId: assistant.data.message.id },
          content: [
            {
              type: 'text',
              text: 'The previous response reached its output limit. Continue exactly where it stopped, without repeating completed text or actions. Any tool calls in that truncated response were discarded and were NOT executed. Reissue needed calls with complete arguments, using smaller operations if necessary. Follow the current user instructions.'
            }
          ]
        });
  if (
    events.some(
      (event) => event.type === 'surface/discarded' && event.data.messageIds.includes(message.id)
    )
  )
    return;
  if (!existing) agent.session.append('user/message', message, { surfaceOp: 'append' });
  // Session observers may synchronously cancel during append. Never recreate
  // runnable work after cancel() has emptied the queues.
  if (signal.aborted) {
    agent.session.append('surface/discarded', { messageIds: [message.id] });
    signal.throwIfAborted();
  }
  if (![...agent.inbox.nextStep, ...agent.inbox.nextTurn].some((item) => item.id === message.id))
    agent.inbox.splice('next-step', agent.inbox.nextStep.length, 0, [message]);
}
