import assert from 'node:assert/strict';

export function parseCompletion(raw, protocol) {
  const body = JSON.parse(raw);
  assert.ok(!body.error);
  if (protocol === 'anthropic.messages') {
    assert.ok(['end_turn', 'tool_use', 'stop_sequence'].includes(body.stop_reason));
    return {
      terminal: 'json.message',
      finishReason: body.stop_reason,
      content: body.content,
      tools: body.content
        .filter((b) => b.type === 'tool_use')
        .map((b) => ({ id: b.id, name: b.name, args: b.input })),
      text: body.content
        .filter((b) => b.type === 'text')
        .map((b) => b.text)
        .join(''),
      usage: body.usage
    };
  }
  assert.equal(protocol, 'openai.chat');
  const choice = body.choices[0];
  assert.ok(['stop', 'tool_calls'].includes(choice.finish_reason));
  return {
    terminal: 'json.chat.completion',
    finishReason: choice.finish_reason,
    content: choice.message,
    tools: (choice.message.tool_calls ?? []).map((t) => ({
      id: t.id,
      name: t.function.name,
      args: JSON.parse(t.function.arguments)
    })),
    text: choice.message.content ?? '',
    usage: body.usage
  };
}

export function wireUsageCounts(wire, protocol) {
  const declared = wire.billing_usage;
  if (
    protocol === 'anthropic.messages' &&
    declared?.source === 'oai_chat' &&
    declared.semantic === 'openai'
  ) {
    const u = declared.openai_usage;
    return {
      input: Number(u.prompt_tokens),
      output: Number(u.completion_tokens),
      total: Number(u.total_tokens ?? u.prompt_tokens + u.completion_tokens),
      cache: Number(u.prompt_tokens_details?.cached_tokens ?? 0),
      semantics: 'declared-openai'
    };
  }
  const input =
    Number(wire.input_tokens ?? wire.prompt_tokens) +
    (protocol === 'anthropic.messages'
      ? Number(wire.cache_read_input_tokens ?? 0) + Number(wire.cache_creation_input_tokens ?? 0)
      : 0);
  const output = Number(wire.output_tokens ?? wire.completion_tokens);
  return { input, output, total: Number(wire.total_tokens ?? input + output), semantics: protocol };
}

export function parseStream(raw, protocol) {
  const entries = raw
    .split(/\r?\n/)
    .filter((s) => s.startsWith('data:'))
    .map((s) => s.slice(5).trim());
  const events = entries.filter((s) => s && s !== '[DONE]').map((s) => JSON.parse(s));
  const error = events.find((e) => e.error || e.type === 'error' || e.type === 'response.failed');
  assert.ok(!error, `Upstream stream error: ${JSON.stringify(error)?.slice(0, 1000)}`);
  if (protocol === 'openai.responses') {
    const terminal = events.find((e) => e.type === 'response.completed');
    assert.ok(
      terminal && terminal.response?.status === 'completed',
      'Responses stream missing completed response'
    );
    const output = terminal.response.output;
    return {
      terminal: 'response.completed',
      finishReason: terminal.response.status,
      content: output,
      tools: output
        .filter((i) => i.type === 'function_call')
        .map((i) => ({ id: i.call_id, name: i.name, args: JSON.parse(i.arguments) })),
      text: output
        .flatMap((i) => i.content ?? [])
        .map((i) => i.text ?? '')
        .join(''),
      usage: terminal.response.usage
    };
  }
  if (protocol === 'anthropic.messages') {
    assert.ok(
      events.some((e) => e.type === 'message_stop'),
      'Messages stream missing message_stop'
    );
    const finishReason = events.find((e) => e.type === 'message_delta')?.delta?.stop_reason;
    assert.ok(
      ['end_turn', 'tool_use', 'stop_sequence'].includes(finishReason),
      `Messages bad stop reason: ${finishReason}`
    );
    const blocks = [];
    const inputs = new Map();
    for (const e of events) {
      if (e.type === 'content_block_start')
        blocks[e.index] = globalThis.structuredClone(e.content_block);
      if (e.type === 'content_block_delta') {
        const b = blocks[e.index],
          d = e.delta;
        if (d.text) b.text = (b.text ?? '') + d.text;
        if (d.thinking) b.thinking = (b.thinking ?? '') + d.thinking;
        if (d.signature) b.signature = (b.signature ?? '') + d.signature;
        if (d.partial_json) inputs.set(e.index, (inputs.get(e.index) ?? '') + d.partial_json);
      }
    }
    for (const [i, value] of inputs) blocks[i].input = JSON.parse(value);
    const usage = {
      ...events.find((e) => e.type === 'message_start')?.message?.usage,
      ...events.find((e) => e.type === 'message_delta')?.usage
    };
    return {
      terminal: 'message_stop',
      finishReason,
      content: blocks,
      tools: blocks
        .filter((b) => b.type === 'tool_use')
        .map((b) => ({ id: b.id, name: b.name, args: b.input })),
      text: blocks.map((b) => b.text ?? '').join(''),
      usage
    };
  }
  assert.ok(entries.includes('[DONE]'), 'Chat stream missing [DONE]');
  const tools = [],
    message = { role: 'assistant', content: '' };
  let finishReason, usage;
  for (const e of events) {
    if (e.usage) usage = e.usage;
    const c = e.choices?.[0];
    if (!c) continue;
    if (c.finish_reason) finishReason = c.finish_reason;
    const d = c.delta ?? {};
    for (const k of ['content', 'reasoning_content'])
      if (d[k]) message[k] = (message[k] ?? '') + d[k];
    for (const t of d.tool_calls ?? []) {
      const dest = (tools[t.index] ??= {
        id: '',
        type: 'function',
        function: { name: '', arguments: '' }
      });
      if (t.id) dest.id += t.id;
      if (t.function?.name) dest.function.name += t.function.name;
      if (t.function?.arguments) dest.function.arguments += t.function.arguments;
    }
  }
  assert.ok(
    ['stop', 'tool_calls'].includes(finishReason),
    `Chat bad finish reason: ${finishReason}`
  );
  const actualTools = tools.filter(Boolean); // Some upstreams use content-block indices, starting at 1 or 2.
  if (actualTools.length) message.tool_calls = actualTools;
  return {
    terminal: '[DONE]',
    finishReason,
    content: message,
    text: message.content,
    tools: actualTools.map((t) => ({
      id: t.id,
      name: t.function.name,
      args: JSON.parse(t.function.arguments)
    })),
    usage
  };
}
const shape = {
  type: 'object',
  properties: { step: { type: 'integer' } },
  required: ['step'],
  additionalProperties: false
};
export function bodyFor(model, protocol, history, round, profile = 'forced') {
  const common = { model, stream: true };
  if (profile === 'auto') {
    // Thinking-only suppliers reject forced tool selection and disabling thinking.
    const body = bodyFor(model, protocol, history, round, 'forced');
    delete body.thinking;
    body.tool_choice = protocol === 'anthropic.messages' ? { type: 'auto' } : 'auto';
    if (protocol === 'openai.responses') body.max_output_tokens = 8192;
    else body.max_tokens = 8192;
    return body;
  }
  if (protocol === 'openai.responses')
    return {
      ...common,
      store: false,
      max_output_tokens: 4096,
      input: history,
      tools: [
        {
          type: 'function',
          name: 'acceptance_lookup',
          description: 'Read the synthetic test value for step 1 or 2.',
          parameters: shape,
          strict: true
        }
      ],
      tool_choice: round < 3 ? { type: 'function', name: 'acceptance_lookup' } : 'none'
    };
  if (protocol === 'anthropic.messages')
    return {
      ...common,
      max_tokens: 4096,
      thinking: { type: 'disabled' },
      messages: history,
      tools: [
        {
          name: 'acceptance_lookup',
          description: 'Read the synthetic test value for step 1 or 2.',
          input_schema: shape
        }
      ],
      tool_choice: round < 3 ? { type: 'tool', name: 'acceptance_lookup' } : { type: 'auto' }
    };
  return {
    ...common,
    max_tokens: 4096,
    stream_options: { include_usage: true },
    messages: history,
    tools: [
      {
        type: 'function',
        function: {
          name: 'acceptance_lookup',
          description: 'Read the synthetic test value for step 1 or 2.',
          parameters: shape
        }
      }
    ],
    tool_choice: round < 3 ? { type: 'function', function: { name: 'acceptance_lookup' } } : 'none'
  };
}
