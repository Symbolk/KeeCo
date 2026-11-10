// US14 item 3 — fixture model provider for the live drill (LOCAL only).
// Mirrors the proven tests/cordis-business-acceptance.pg.test.ts fixture
// semantics as a standalone OpenAI-compatible server, extended with the
// scenario routing the HC24 §3 chains need (measure / office artifact /
// multi-tool orchestration with a steer window / question lane):
//   - scenario is keyed on the FIRST user message text (keywords below), so
//     mid-run steer messages never re-route an in-flight chain;
//   - tool calls go to the native plugin tool (name contains 'native') or the
//     named native tools (session.office / session.question);
//   - ORCHESTRATE pauses before the second tool call (US14_PAUSE_MS, default
//     12s) so a real UI steer can land mid-run; the final answer reports
//     whether the steer was adopted (STEERED vs UNSTEERED);
//   - INNER_REQUEST texts (a governed tool consuming this same model) answer
//     with INNER_ANSWER so parent/child calls are unambiguous in the log;
//   - every request is appended to a JSONL log for drill evidence;
//   - /observe receives plugin run-observed callbacks (non-tool observer lane).
// This is a declared controllable provider (HC24 §3): it never impersonates a
// real model result — every answer is prefixed with a DRILL_* / FINAL: marker.
// Never touches any database — the drill server owns the ledger.
import { createServer } from 'node:http';
import { appendFileSync } from 'node:fs';

const PORT = Number(process.argv[2] ?? 4590);
const LOG = process.argv[3] ?? '/tmp/us14-fixture-model.jsonl';
const PAUSE_MS = Number(process.env.US14_PAUSE_MS ?? 12_000);
const observations = [];

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const textOf = (message) =>
  typeof message?.content === 'string'
    ? message.content
    : Array.isArray(message?.content)
      ? message.content.map((part) => part.text ?? '').join('')
      : '';
const toolCall = (name, args) => ({
  role: 'assistant',
  content: null,
  tool_calls: [
    {
      id: `fixture-${name}-${Date.now()}`,
      type: 'function',
      function: { name, arguments: JSON.stringify(args) }
    }
  ]
});
/** One scripted turn: which tool to call (if any) and the final answer. */
function route(messages, tools) {
  const names = tools.map((tool) => tool.function?.name ?? '?');
  const has = (name) => names.includes(name);
  const pluginTool = tools.find((name) => (name.function?.name ?? '').includes('native'));
  const firstUser = messages.find((message) => message.role === 'user');
  const afterFirst = firstUser ? messages.slice(messages.indexOf(firstUser) + 1) : [];
  const results = afterFirst.filter((message) => message.role === 'tool');
  const steers = afterFirst.filter((message) => message.role === 'user');
  const lastResult = results[results.length - 1];
  const firstText = textOf(firstUser);
  const steerText = steers.map(textOf).filter(Boolean).join(' | ');
  const missing = (name) => `TOOL_MISSING:${name}(offered=${names.join(',')})`;

  // A governed tool consuming this model in-process (consult's inner call).
  if (firstText.startsWith('INNER_REQUEST')) return { content: `INNER_ANSWER:${firstText}` };

  // Delegated child runs carry only their task prompt (B09 minimal context):
  // answer directly — the parent merges this through session.delegations.
  if (firstText.includes('CHILD_REPORT')) {
    return { content: `CHILD_DONE:${firstText.slice(0, 60)}` };
  }

  if (firstText.includes('DELEGATE')) {
    // Fan out one child, then wait on the read tool until it settles —
    // "pending or unknown results are never treated as complete".
    if (results.length === 0) {
      if (!has('session_delegate')) return { content: missing('session.delegate') };
      return {
        call: [
          'session_delegate',
          {
            task: 'CHILD_REPORT: run the unified-session delegation drill and return one line.'
          }
        ]
      };
    }
    const poll = textOf(lastResult);
    const settled = poll.includes('CHILD_DONE') || poll.includes('"state":"settled"');
    const failed = poll.includes('"state":"failed"') || poll.includes('"state":"canceled"');
    if (!settled && !failed) {
      if (!has('session_delegations')) return { content: missing('session.delegations') };
      // Real polling cadence: give the child run time to dispatch and settle
      // instead of burning the call budget on back-to-back reads.
      return { pauseMs: 1_500, call: ['session_delegations', {}] };
    }
    return { content: `DELEGATED ${poll}` };
  }

  if (firstText.includes('ORCHESTRATE')) {
    if (results.length === 0) {
      if (!pluginTool) return { content: missing('native-plugin') };
      return {
        call: [pluginTool.function.name, { operation: 'measure', arguments: { text: firstText } }]
      };
    }
    if (results.length === 1) {
      if (!pluginTool) return { content: missing('native-plugin') };
      return {
        pauseMs: PAUSE_MS,
        call: [pluginTool.function.name, { operation: 'consult', arguments: { text: firstText } }]
      };
    }
    const measure = textOf(results[0]);
    const consult = textOf(results[1] ?? results[0]);
    return {
      content: `ORCHESTRATED${steerText ? ' STEERED:' + steerText : ' UNSTEERED'} measure=${measure} consult=${consult}`
    };
  }

  if (firstText.includes('OFFICE')) {
    if (results.length === 0) {
      // OpenAI wire names are sanitized (dots → underscores); check/call the
      // wire form, the runtime restores the real capability id.
      if (!has('session_office')) return { content: missing('session.office') };
      return {
        call: [
          'session_office',
          {
            operation: 'create',
            arguments: { title: 'US14 drill artifact', format: 'docx' }
          }
        ]
      };
    }
    return { content: `OFFICE_DOC:${textOf(lastResult)}` };
  }

  if (firstText.includes('MEASURE')) {
    if (results.length === 0) {
      if (!pluginTool) return { content: missing('native-plugin') };
      return {
        call: [pluginTool.function.name, { operation: 'measure', arguments: { text: firstText } }]
      };
    }
    return { content: `MEASURED:${textOf(lastResult)}` };
  }

  if (firstText.includes('ASKQUESTION')) {
    if (results.length === 0) {
      // Sanitized wire name (see OFFICE lane note above).
      if (!has('session_question')) return { content: missing('session.question') };
      return {
        call: [
          'session_question',
          {
            question: 'US14 drill: 需要人工确认后才能继续，请选择处理方式。',
            options: ['按原计划继续', '改用简化口径']
          }
        ]
      };
    }
    return { content: `RESUMED_WITH:${textOf(lastResult)}` };
  }

  // Default tool scenario (published-agent entry): one governed-model consult.
  if (results.length === 0 && pluginTool) {
    return {
      call: [pluginTool.function.name, { operation: 'consult', arguments: { text: 'hello' } }]
    };
  }
  if (results.length > 0) return { content: textOf(lastResult) };
  return { content: `DRILL_MODEL_ANSWER:${firstText.slice(0, 80)}` };
}

const server = createServer(async (req, res) => {
  let raw = '';
  for await (const chunk of req) raw += String(chunk);
  let body;
  try {
    body = JSON.parse(raw);
  } catch {
    body = {};
  }
  const record = {
    at: new Date().toISOString(),
    method: req.method,
    url: req.url,
    messages: body.messages?.length ?? 0,
    tools: (body.tools ?? []).map((tool) => tool.function?.name ?? '?')
  };
  appendFileSync(LOG, JSON.stringify(record) + '\n');
  res.setHeader('content-type', 'application/json');
  if (req.url === '/observe') {
    observations.push(body);
    appendFileSync(LOG, JSON.stringify({ at: record.at, observe: body }) + '\n');
    res.end('{}');
    return;
  }
  const decision = route(body.messages ?? [], body.tools ?? []);
  if (decision.pauseMs) {
    appendFileSync(LOG, JSON.stringify({ at: record.at, pause_ms: decision.pauseMs }) + '\n');
    await sleep(decision.pauseMs);
  }
  const message = decision.call
    ? toolCall(decision.call[0], decision.call[1])
    : { role: 'assistant', content: `FINAL:${decision.content}` };
  appendFileSync(
    LOG,
    JSON.stringify({
      at: new Date().toISOString(),
      response: decision.call
        ? { tool: decision.call[0], args: decision.call[1] }
        : decision.content
    }) + '\n'
  );
  res.end(
    JSON.stringify({
      choices: [{ index: 0, message, finish_reason: decision.call ? 'tool_calls' : 'stop' }],
      usage: { prompt_tokens: 2, completion_tokens: 2, total_tokens: 4 }
    })
  );
});

server.listen(PORT, '127.0.0.1', () => {
  console.log(
    `us14 fixture model listening on http://127.0.0.1:${PORT} (log ${LOG}, steer pause ${PAUSE_MS}ms)`
  );
});
