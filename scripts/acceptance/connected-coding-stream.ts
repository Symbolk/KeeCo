import type { ModelStreamDelta } from '@keeco/agent-runtime';

type ToolCall = { id: string; name: string; arguments: string };
type Result = {
  content: string | null;
  reasoning?: string | undefined;
  toolCalls: ToolCall[];
  termination?: 'max-tokens' | undefined;
};

/** Relay actual generation progress; never synthesize heartbeat text. */
export function codingStreamRelay(write: (chunk: string) => void) {
  let text = '',
    reasoning = '',
    emitted = false;
  const tools = new Map<number, ToolCall>();
  const frame = (delta: Record<string, unknown>) => {
    emitted = true;
    write(`data: ${JSON.stringify({ choices: [{ index: 0, delta, finish_reason: null }] })}\n\n`);
  };
  const delta = (value: ModelStreamDelta) => {
    if (value.reset) {
      // OpenAI chat has no accumulator reset frame. An incomplete failed stream
      // must be retried by its caller instead of concatenating two attempts.
      if (emitted) throw new Error('acceptance_stream_reset');
      return;
    }
    if (value.reasoning) {
      reasoning += value.reasoning;
      frame({ reasoning_content: value.reasoning });
    }
    if (value.text) {
      text += value.text;
      frame({ content: value.text });
    }
    if (value.toolCall) {
      const call = value.toolCall;
      const current = tools.get(call.index) ?? { id: '', name: '', arguments: '' };
      if (call.id) current.id = call.id;
      if (call.name) current.name = call.name;
      if (call.arguments) current.arguments += call.arguments;
      tools.set(call.index, current);
      if (call.id || call.name || call.arguments)
        frame({
          tool_calls: [
            {
              index: call.index,
              type: 'function',
              ...(call.id ? { id: call.id } : {}),
              function: {
                ...(call.name ? { name: call.name } : {}),
                ...(call.arguments ? { arguments: call.arguments } : {})
              }
            }
          ]
        });
    }
  };
  const finish = (result: Result, usage?: object) => {
    const content = result.content ?? '';
    const ordered = [...tools].sort(([a], [b]) => a - b);
    if (
      !content.startsWith(text) ||
      (result.termination !== 'max-tokens' && ordered.length > result.toolCalls.length) ||
      (result.reasoning !== undefined && !result.reasoning.startsWith(reasoning))
    )
      throw new Error('acceptance_stream_result_mismatch');
    // Validate the full final envelope before sending any missing suffixes.
    for (const [ordinal, [, call]] of ordered.entries()) {
      // Truncated tool fragments are intentionally discarded by the provider adapter.
      if (result.termination === 'max-tokens') break;
      const final = result.toolCalls[ordinal]!;
      if (
        (call.id && call.id !== final.id) ||
        (call.name && call.name !== final.name) ||
        !final.arguments.startsWith(call.arguments)
      )
        throw new Error('acceptance_stream_result_mismatch');
    }
    if (content.length > text.length) delta({ text: content.slice(text.length) });
    if (result.reasoning !== undefined && result.reasoning.length > reasoning.length)
      delta({ reasoning: result.reasoning.slice(reasoning.length) });
    const nextIndex = (ordered.at(-1)?.[0] ?? -1) + 1;
    result.toolCalls.forEach((call, ordinal) => {
      const previous = ordered[ordinal];
      delta({
        toolCall: {
          index: previous?.[0] ?? nextIndex + ordinal - ordered.length,
          id: call.id,
          name: call.name,
          arguments: call.arguments.slice(previous?.[1].arguments.length ?? 0)
        }
      });
    });
    write(
      `data: ${JSON.stringify({ choices: [{ index: 0, delta: {}, finish_reason: result.termination === 'max-tokens' ? 'length' : result.toolCalls.length ? 'tool_calls' : 'stop' }], ...(usage ? { usage } : {}) })}\n\ndata: [DONE]\n\n`
    );
  };
  return { delta, finish };
}
