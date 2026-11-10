import { newEntityId } from '@keeco/ids';
import type { ModelClient, ModelGenerateRequest, ModelResponse } from '@keeco/agent-protocol';

/**
 * Deterministic development model. It answers immediately and never calls a
 * provider — it exists so the runtime loop, ledger and recovery can be
 * exercised without credentials. Output is clearly labeled; do not mistake it
 * for a model integration.
 */
export class EchoModelAdapter implements ModelClient {
  readonly id = 'echo-local';

  async generate(request: ModelGenerateRequest): Promise<ModelResponse> {
    // Tool replies already in the transcript conclude the turn — otherwise a
    // marker in the user prompt would loop tool calls forever.
    const replies = request.transcript.filter((entry) => entry.role === 'tool');
    if (replies.length)
      return { content: `done: ${replies.map((r) => r.content).join('; ')}`, toolCalls: [] };
    const user = request.transcript.findLast((entry) => entry.role === 'user');
    const prompt = user?.content ?? '';
    const tool = request.tools[0]?.id;
    if (tool && prompt.includes('[use-tool]')) {
      const text = prompt.split('[use-tool]')[1]?.trim() || 'hello';
      return {
        content: null,
        toolCalls: [{ id: newEntityId(), name: tool, arguments: JSON.stringify({ text }) }]
      };
    }
    return { content: `echo: ${prompt}`, toolCalls: [] };
  }
}

/**
 * Scripted model for tests: replays queued responses in order. Deterministic
 * multi-step loops without provider traffic.
 */
export class ScriptedModelAdapter implements ModelClient {
  readonly id: string;
  private queue: ModelResponse[];

  constructor(responses: ModelResponse[], id = 'scripted') {
    this.id = id;
    this.queue = [...responses];
  }

  async generate(): Promise<ModelResponse> {
    const next = this.queue.shift();
    if (!next) return { content: 'scripted exhausted', toolCalls: [] };
    return next;
  }
}
