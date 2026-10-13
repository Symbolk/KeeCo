// Bounded synthetic compatibility checks. Secrets remain on the production host.
import { readFile, writeFile } from 'node:fs/promises';
import { SecretsBox } from '@keeco/secrets';
import { parseStream } from './production-protocol-wire.mjs';
const [directory, mode] = process.argv.slice(2);
const source = JSON.parse(await readFile(`${directory}/catalog.private.json`, 'utf8'));
const provider = source.providers.find((p) => p.provider_key === 'sophnet');
if (provider?.base_url !== 'https://www.sophnet.com/api/open-apis/v1')
  throw Error('Unexpected provider');
const key = new SecretsBox(
  JSON.parse(await readFile(`${directory}/test-master.private.json`, 'utf8'))
).decrypt(provider.credential_ref);
const results = [];
async function call(label, endpoint, body, standard = false) {
  const url = `${standard ? 'https://api.sophnet.com/v1' : provider.base_url}/${endpoint}`;
  const r = await globalThis.fetch(url, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      authorization: `Bearer ${key}`,
      'x-api-key': key,
      'anthropic-version': '2023-06-01'
    },
    body: JSON.stringify(body),
    signal: globalThis.AbortSignal.timeout(120000)
  });
  const raw = await r.text();
  await writeFile(
    `${directory}/compat-${label}.json`,
    JSON.stringify({ url, request: body, status: r.status, response: raw }),
    { mode: 0o600 }
  );
  let parsed;
  try {
    parsed = r.ok
      ? body.stream
        ? parseStream(raw, endpoint === 'messages' ? 'anthropic.messages' : 'openai.chat')
        : JSON.parse(raw)
      : undefined;
  } catch (e) {
    parsed = { error: e.message };
  }
  const result = {
    label,
    status: r.status,
    text: parsed?.text ?? parsed?.choices?.[0]?.message?.content,
    tools: parsed?.tools,
    usage: parsed?.usage,
    error: r.ok ? parsed?.error : raw.slice(0, 600)
  };
  results.push(result);
  console.log(JSON.stringify(result));
  await writeFile(`${directory}/compat-${mode}-summary.json`, JSON.stringify(results, null, 2), {
    mode: 0o600
  });
}
if (mode === 'claude') {
  const input = {
    type: 'tool_use',
    id: 'toolu_acceptance',
    name: 'acceptance_lookup',
    input: { step: 1 }
  };
  const output = {
    type: 'tool_result',
    tool_use_id: input.id,
    content: '{"final_code":"E2E_f96b83fe257c4b"}'
  };
  const base = {
    model: 'claude-opus-4-6',
    stream: true,
    max_tokens: 512,
    stream_options: { include_usage: true },
    tools: [
      {
        type: 'function',
        function: {
          name: 'acceptance_lookup',
          description: 'Read test value',
          parameters: { type: 'object', properties: { step: { type: 'integer' } } }
        }
      }
    ],
    tool_choice: 'none',
    messages: [
      {
        role: 'user',
        content: 'Call acceptance_lookup step=1 then reply with its final_code only.'
      },
      {
        role: 'assistant',
        content: null,
        tool_calls: [
          {
            id: input.id,
            type: 'function',
            function: { name: input.name, arguments: JSON.stringify(input.input) }
          }
        ]
      },
      { role: 'tool', tool_call_id: input.id, content: output.content }
    ]
  };
  const variants = [
    ['null', (b) => b],
    ['nonstream', (b) => ({ ...b, stream: false })],
    [
      'custom-array',
      (b) => ({
        ...b,
        messages: b.messages.map((m, i) =>
          i === 1
            ? { ...m, custom_tool_data: [input] }
            : i === 2
              ? { ...m, custom_tool_data: [output] }
              : m
        )
      })
    ],
    [
      'native-blocks',
      (b) => ({
        ...b,
        messages: [
          b.messages[0],
          { role: 'assistant', content: [input] },
          { role: 'user', content: [output] }
        ]
      })
    ],
    [
      'custom-object',
      (b) => ({
        ...b,
        messages: b.messages.map((m, i) =>
          i === 1
            ? { ...m, custom_tool_data: input }
            : i === 2
              ? { ...m, custom_tool_data: output }
              : m
        )
      })
    ]
  ];
  for (const [name, transform] of variants)
    await call(name, 'chat/completions', transform(globalThis.structuredClone(base)));
} else if (mode === 'kimi') {
  const base = {
    model: 'Kimi-K2.7-Code',
    max_tokens: 2048,
    stream: true,
    messages: [{ role: 'user', content: 'Return exactly the text PROTOCOL_RECOVERY_OK.' }]
  };
  for (const [name, change, standard] of [
    ['default-old', {}, false],
    ['enabled-old', { thinking: { type: 'enabled', budget_tokens: 1024 } }, false],
    ['default-standard', {}, true],
    ['enabled-standard', { thinking: { type: 'enabled', budget_tokens: 1024 } }, true]
  ])
    await call(name, 'messages', { ...base, ...change }, standard);
} else if (mode === 'kimi-replay') {
  const original = JSON.parse(await readFile(`${directory}/kimi-failed.request.json`, 'utf8'));
  original.model = 'Kimi-K2.7-Code';
  for (const [name, change, standard] of [
    ['replay-default', {}, false],
    ['replay-enabled', { thinking: { type: 'enabled', budget_tokens: 2048 } }, false],
    ['replay-standard', {}, true]
  ])
    await call(name, 'messages', { ...original, ...change }, standard);
} else if (mode === 'qwen') {
  const base = {
    model: 'qwen3-coder-plus',
    max_tokens: 32,
    messages: [{ role: 'user', content: 'Reply OK.' }]
  };
  await call('qwen-plain-json', 'chat/completions', { ...base, stream: false });
  await call(
    'qwen-plain-stream',
    'chat/completions',
    { ...base, stream: true, stream_options: { include_usage: true } },
    true
  );
  await call('qwen-messages', 'messages', { ...base, stream: false });
} else if (mode === 'models') {
  for (const [label, base] of [
    ['old', provider.base_url],
    ['standard', 'https://api.sophnet.com/v1']
  ]) {
    const r = await globalThis.fetch(`${base}/models`, {
      headers: { authorization: `Bearer ${key}` },
      signal: globalThis.AbortSignal.timeout(30000)
    });
    const raw = await r.text();
    await writeFile(`${directory}/models-${label}.json`, raw, { mode: 0o600 });
    console.log(
      JSON.stringify({
        label,
        status: r.status,
        models: r.ok ? JSON.parse(raw).data?.map((m) => m.id) : raw.slice(0, 200)
      })
    );
  }
} else throw Error('Unknown mode');
