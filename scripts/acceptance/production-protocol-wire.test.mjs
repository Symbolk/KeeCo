import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseStream } from './production-protocol-wire.mjs';

test('assembles sparse tool indices without inventing extra calls', () => {
  const raw =
    [
      {
        choices: [
          {
            delta: {
              tool_calls: [
                {
                  index: 2,
                  id: 'external-call',
                  type: 'function',
                  function: { name: 'lookup', arguments: '{"step":' }
                }
              ]
            }
          }
        ]
      },
      {
        choices: [
          {
            delta: { tool_calls: [{ index: 2, function: { arguments: '2}' } }] },
            finish_reason: 'tool_calls'
          }
        ]
      },
      { choices: [], usage: { prompt_tokens: 20, completion_tokens: 8, total_tokens: 28 } }
    ]
      .map((e) => `data: ${JSON.stringify(e)}\n\n`)
      .join('') + 'data: [DONE]\n\n';
  const result = parseStream(raw, 'openai.chat');
  assert.deepEqual(result.tools, [{ id: 'external-call', name: 'lookup', args: { step: 2 } }]);
  assert.equal(result.content.tool_calls.length, 1);
  assert.throws(() => parseStream(raw.replace('data: [DONE]', ''), 'openai.chat'), /missing/);
});

test('refuses a stream that ends because its token budget was exhausted', () => {
  assert.throws(
    () =>
      parseStream(
        'data: {"choices":[{"delta":{},"finish_reason":"length"}]}\n\ndata: [DONE]\n\n',
        'openai.chat'
      ),
    /bad finish reason/
  );
});

test('refuses Responses failure even if an earlier delta was received', () => {
  assert.throws(
    () =>
      parseStream(
        'data: {"type":"response.output_text.delta","delta":"ok"}\n\ndata: {"type":"response.failed","response":{"status":"failed"}}\n\n',
        'openai.responses'
      ),
    /stream error/
  );
});
