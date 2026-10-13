// Bounded direct-upstream comparison, never counted as a gateway/settlement pass.
import { readFile, writeFile } from 'node:fs/promises';
import { SecretsBox } from '@keeco/secrets';
import { parseStream, bodyFor } from './production-protocol-wire.mjs';

const [directory, selected, variant = 'original', label = variant] = process.argv.slice(2);
const source = JSON.parse(await readFile(`${directory}/catalog.private.json`, 'utf8'));
const box = new SecretsBox(
  JSON.parse(await readFile(`${directory}/test-master.private.json`, 'utf8'))
);
const routes = source.routes.filter((r) => selected.split(',').includes(r.id));
if (!routes.length || routes.length > 5) throw Error('Select 1–5 exact routes');
const results = [];
const alternateBase = process.env.ACCEPTANCE_SOPHNET_STANDARD === '1';
for (const route of routes) {
  const provider = source.providers.find((p) => p.id === route.provider_id);
  if (alternateBase && provider.base_url !== 'https://www.sophnet.com/api/open-apis/v1')
    throw Error('Unexpected supplier');
  const baseUrl = alternateBase ? 'https://api.sophnet.com/v1' : provider.base_url;
  const history = [
    {
      role: 'user',
      content:
        'Isolated acceptance test. First call acceptance_lookup with step=1. After receiving its result, call acceptance_lookup with step=2. After that result, answer exactly its final_code. Do not invent results or call tools in parallel.'
    }
  ];
  const result = {
    routeId: route.id,
    model: route.upstream_model_id,
    protocol: route.protocol,
    variant,
    baseUrl,
    rounds: []
  };
  try {
    for (let round = 1; round <= 3; round++) {
      const body = bodyFor(
        route.upstream_model_id,
        route.protocol,
        history,
        round,
        variant === 'explicit' ? 'auto' : 'forced'
      );
      const endpoint =
        route.protocol === 'anthropic.messages'
          ? 'messages'
          : route.protocol === 'openai.responses'
            ? 'responses'
            : 'chat/completions';
      const key = box.decrypt(provider.credential_ref);
      const response = await globalThis.fetch(`${baseUrl.replace(/\/$/, '')}/${endpoint}`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          ...(route.protocol === 'anthropic.messages'
            ? { 'x-api-key': key, 'anthropic-version': '2023-06-01' }
            : { authorization: `Bearer ${key}` })
        },
        body: JSON.stringify(body),
        signal: globalThis.AbortSignal.timeout(150000)
      });
      const raw = await response.text();
      await writeFile(
        `${directory}/direct-${label}-${route.id}-${round}.json`,
        JSON.stringify({ request: body, status: response.status, response: raw }),
        { mode: 0o600 }
      );
      if (!response.ok) throw Error(`HTTP ${response.status}: ${raw.slice(0, 1000)}`);
      const parsed = parseStream(raw, route.protocol);
      result.rounds.push(parsed);
      if (round < 3) {
        const tool = parsed.tools[0];
        if (!tool) throw Error('Missing tool');
        if (tool.args.step !== round)
          result.semanticError = `Round ${round}: step=${tool.args.step}`;
        const output = JSON.stringify(
          round === 1
            ? { next_step: 2, instruction: 'Call acceptance_lookup with step=2 now.' }
            : {
                final_code: 'E2E_0123456789abcdef0123',
                instruction: 'No more tools. Reply exactly with final_code.'
              }
        );
        if (route.protocol === 'openai.responses')
          history.push(...parsed.content, {
            type: 'function_call_output',
            call_id: tool.id,
            output
          });
        else if (route.protocol === 'anthropic.messages')
          history.push(
            { role: 'assistant', content: parsed.content },
            {
              role: 'user',
              content: [{ type: 'tool_result', tool_use_id: tool.id, content: output }]
            }
          );
        else history.push(parsed.content, { role: 'tool', tool_call_id: tool.id, content: output });
        if (variant === 'explicit')
          history.push({
            role: 'user',
            content:
              round === 1
                ? 'Step 1 is complete. Now call acceptance_lookup with step=2.'
                : 'Step 2 is complete. Do not call a tool. Reply exactly with the final_code from the last tool result.'
          });
      }
    }
  } catch (e) {
    result.error = e.message;
  }
  results.push(result);
  console.log(
    JSON.stringify({
      model: result.model,
      protocol: result.protocol,
      rounds: result.rounds.length,
      error: result.error,
      semanticError: result.semanticError,
      text: result.rounds.at(-1)?.text
    })
  );
  await writeFile(`${directory}/direct-${label}.json`, JSON.stringify(results, null, 2), {
    mode: 0o600
  });
}
