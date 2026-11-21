import type { NativeAgentHistory } from '@keeco/contracts';
import { record } from './desktop-rpc.js';

/** Only public user/assistant text becomes conversation content. Tool results,
 * reasoning, configuration and credentials are never flattened into messages. */
export class NativeHistoryCollector {
  private messages: NativeAgentHistory['messages'] = [];
  private size = 0;
  private truncated = false;
  private nextIndex = 0;
  add(role: 'input' | 'agent', text: unknown) {
    if (typeof text !== 'string' || !text.trim()) return;
    this.truncated ||= text.length > 200_000;
    const content = text.slice(-200_000);
    this.size += content.length;
    this.messages.push({ role, text: content, index: this.nextIndex++ });
    while (this.messages.length > 500 || this.size > 200_000) {
      this.size -= this.messages.shift()!.text.length;
      this.truncated = true;
    }
  }
  acp(update: Record<string, unknown>) {
    const content = record(update.content);
    if (content.type !== 'text') return;
    if (update.sessionUpdate === 'user_message_chunk') this.add('input', content.text);
    if (update.sessionUpdate === 'agent_message_chunk') this.add('agent', content.text);
  }
  result(truncated = false): NativeAgentHistory {
    return { state: 'ready', messages: this.messages, truncated: this.truncated || truncated };
  }
}

export function nativeMessageText(content: unknown): string {
  if (typeof content === 'string') return content;
  if (!Array.isArray(content)) return '';
  return content
    .map((value) => {
      const block = record(value);
      return block.type === 'text' && typeof block.text === 'string' ? block.text : '';
    })
    .filter(Boolean)
    .join('\n');
}
