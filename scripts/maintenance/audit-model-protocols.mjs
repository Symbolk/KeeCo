import { loadConfig } from '@keeco/config';
import { createPool } from '@keeco/storage';
import { ProviderCredentialResolver } from '@keeco/model-gateway';
import { SecretsBox } from '@keeco/secrets';

// Read-only catalog scan. Synthetic, bounded upstream calls; no KeeCo test rows,
// no credential output, no automatic configuration changes or protocol conversion.
const config = await loadConfig(process.argv[2]);
const pool = createPool(config.database, () => {});
const box = new SecretsBox(config.secrets);
let rows;
try {
  const db = await pool.connect();
  try {
    await db.query('BEGIN READ ONLY');
    rows = (
      await db.query(`SELECT m.id,m.tenant_id,m.model_id,m.upstream_model_id,m.status,
      p.id AS provider_id,p.base_url,p.credential_ref,p.status AS provider_status,
      jsonb_agg(jsonb_build_object('id',r.id,'protocol',r.protocol,'status',r.status,'upstreamModelId',r.upstream_model_id,'kind',r.route_kind)) AS routes
      FROM models m JOIN model_providers p ON p.id=m.provider_id AND NOT p.deleted
      LEFT JOIN model_routes r ON r.model_catalog_id=m.id AND NOT r.deleted
      WHERE NOT m.deleted GROUP BY m.id,p.id ORDER BY m.model_id`)
    ).rows;
    await db.query('ROLLBACK');
  } finally {
    db.release();
  }
} finally {
  await pool.end();
}
const mode = process.argv[3];
const protocols =
  mode === '--gemini'
    ? ['gemini.generate_content']
    : ['openai.chat', 'openai.responses', 'anthropic.messages'];
const jobs = rows.flatMap((row) =>
  row.status === 'enabled' &&
  row.provider_status === 'active' &&
  (mode !== '--gemini' || row.upstream_model_id.startsWith('gemini-')) &&
  (mode !== '--retry' ||
    ['MiniMax-M2.7', 'doubao-seed-2-1-pro-260628', 'qwen3-coder-plus'].includes(
      row.upstream_model_id
    ))
    ? protocols.map((protocol) => ({ row, protocol }))
    : []
);
console.log(
  JSON.stringify({
    kind: 'inventory',
    models: rows.map(({ credential_ref, base_url, ...row }) => row),
    calls: jobs.length
  })
);
let index = 0;
async function probe({ row, protocol }) {
  const controller = new globalThis.AbortController();
  const timer = globalThis.setTimeout(() => controller.abort(), 75000);
  const started = Date.now();
  const report = {
    kind: 'probe',
    modelId: row.model_id,
    catalogId: row.id,
    providerId: row.provider_id,
    protocol,
    accepted: false
  };
  const key = new ProviderCredentialResolver(box).resolve({
    id: row.provider_id,
    tenantId: row.tenant_id,
    baseUrl: row.base_url,
    credentialRef: row.credential_ref
  });
  const native = protocol === 'anthropic.messages';
  const responses = protocol === 'openai.responses';
  const gemini = protocol === 'gemini.generate_content';
  const endpoint = responses ? 'responses' : native ? 'messages' : 'chat/completions';
  const body = gemini
    ? {
        contents: [{ role: 'user', parts: [{ text: 'Reply OK.' }] }],
        generationConfig: { maxOutputTokens: 128 }
      }
    : {
        model: row.upstream_model_id,
        stream: true,
        ...(responses
          ? { input: 'Reply OK.', max_output_tokens: 128, store: false }
          : { messages: [{ role: 'user', content: 'Reply OK.' }], max_tokens: 128 })
      };
  try {
    const url = gemini
      ? `${row.base_url.replace(/\/v1\/?$/, '/v1beta')}/models/${encodeURIComponent(row.upstream_model_id)}:streamGenerateContent?alt=sse`
      : `${row.base_url.replace(/\/$/, '')}/${endpoint}`;
    const response = await globalThis.fetch(url, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        ...(gemini
          ? { 'x-goog-api-key': key }
          : native
            ? { 'x-api-key': key, 'anthropic-version': '2023-06-01' }
            : { authorization: `Bearer ${key}` })
      },
      body: JSON.stringify(body),
      signal: controller.signal,
      redirect: 'error'
    });
    report.httpStatus = response.status;
    report.media = response.headers.get('content-type');
    if (!response.ok) {
      const data = await response.json().catch(() => ({}));
      const error = data.error ?? data;
      report.errorCode = error.code ?? error.type;
      // Only the response to the fixed synthetic probe, never a user's body.
      const message = String(error.message ?? error.msg ?? '').replaceAll(key, '[redacted]');
      report.message = message.slice(0, 350);
      return report;
    }
    if (!report.media?.includes('text/event-stream')) {
      const data = await response.json().catch(() => ({}));
      report.accepted =
        !data.error &&
        Boolean(
          gemini ? data.candidates : responses ? data.output : native ? data.content : data.choices
        );
      report.observation = 'json';
      return report;
    }
    const reader = response.body.getReader();
    const decoder = new globalThis.TextDecoder();
    let pending = '';
    let bytes = 0;
    try {
      while (bytes < 256 * 1024) {
        const chunk = await reader.read();
        if (chunk.done) break;
        bytes += chunk.value.byteLength;
        pending += decoder.decode(chunk.value, { stream: true });
        let newline;
        while ((newline = pending.indexOf('\n')) >= 0) {
          const line = pending.slice(0, newline).trim();
          pending = pending.slice(newline + 1);
          if (!line.startsWith('data:')) continue;
          let data;
          try {
            data = JSON.parse(line.slice(5).trim());
          } catch {
            continue;
          }
          if (data.error || data.type === 'error' || data.type === 'response.failed') {
            report.errorCode = data.error?.code ?? data.response?.error?.code ?? 'stream_error';
            return report;
          }
          const delta = data.choices?.[0]?.delta;
          const payload = gemini
            ? data.candidates?.[0]?.content?.parts?.some((part) => part.text)
            : responses
              ? /response\.(output_text|reasoning.*)\.delta/.test(data.type ?? '') &&
                Boolean(data.delta)
              : native
                ? data.type === 'content_block_delta' &&
                  Boolean(data.delta?.text || data.delta?.thinking)
                : Boolean(delta?.content || delta?.reasoning_content);
          const complete = gemini
            ? Boolean(data.candidates?.[0]?.finishReason)
            : responses
              ? data.type === 'response.completed'
              : native
                ? data.type === 'message_stop'
                : Boolean(data.choices?.[0]?.finish_reason);
          if (payload || complete) {
            report.accepted = true;
            report.observation = payload ? 'first_content_delta' : 'completed';
            return report;
          }
        }
      }
      report.observation = 'no_content_or_completion';
    } finally {
      await reader.cancel().catch(() => {});
    }
  } catch (error) {
    report.failure = error.name;
  } finally {
    globalThis.clearTimeout(timer);
    controller.abort();
    report.elapsedMs = Date.now() - started;
  }
  return report;
}
await Promise.all(
  Array.from({ length: 4 }, async () => {
    while (index < jobs.length) {
      const job = jobs[index++];
      console.log(JSON.stringify(await probe(job)));
    }
  })
);
