// Real HTTP + production image + bounded real suppliers; all writes are disposable.
import assert from 'node:assert/strict';
import {
  parseStream,
  parseCompletion,
  bodyFor,
  wireUsageCounts
} from './production-protocol-wire.mjs';
import { randomBytes } from 'node:crypto';
import { readFile, writeFile, mkdir, rm } from 'node:fs/promises';
import { configSchema } from '@keeco/config';
import { createPool, migrate } from '@keeco/storage';
import { newEntityId } from '@keeco/ids';
import { decimalToPicos, formatPicos } from '@keeco/usage';
import { computeCostPicos } from '../../packages/usage/dist/pricing.js';
import { buildApp } from '../../apps/api/dist/app.js';

const [directory, databaseUrl, selection = 'all', suffix = 'initial'] = process.argv.slice(2);
const profile = process.env.ACCEPTANCE_PROFILE ?? 'forced';
const explicitContinuation = process.env.ACCEPTANCE_CONTINUATION === 'explicit';
const nonStreaming = process.env.ACCEPTANCE_NON_STREAMING === '1';
const enabledThinking = process.env.ACCEPTANCE_THINKING === 'enabled';
assert.ok(['forced', 'auto'].includes(profile));
assert.match(new URL(databaseUrl).pathname, /^\/keeco_protocol_test_[a-z0-9_]+$/);
const source = JSON.parse(await readFile(`${directory}/catalog.private.json`, 'utf8'));
const recovery = process.env.ACCEPTANCE_RECOVERY === '1';
if (recovery) {
  assert.notEqual(selection, 'all', 'Recovery requires explicit routes/models');
  for (const route of source.routes) {
    const model = source.models.find((m) => m.id === route.model_catalog_id);
    if (selection.split(',').includes(route.id) || selection.split(',').includes(model.model_id)) {
      route.status = 'enabled';
      model.status = 'enabled';
    }
  }
}
const secrets = JSON.parse(await readFile(`${directory}/test-master.private.json`, 'utf8'));
const schema = `protocol_e2e_${randomBytes(8).toString('hex')}`;
const artifacts = `/tmp/${schema}`;
const database = { connectionString: databaseUrl, schema, maxConnections: 8 };
const pool = createPool(database, () => {});
const abort = new globalThis.AbortController();
const stop = () => abort.abort();
process.once('SIGINT', stop);
process.once('SIGTERM', stop);
const report = {
  startedAt: new Date().toISOString(),
  sourceCapturedAt: source.capturedAt,
  schema,
  database: new URL(databaseUrl).pathname.slice(1),
  cookieName: schema,
  image: process.env.ACCEPTANCE_IMAGE,
  selection,
  requestProfile: profile,
  recovery,
  explicitContinuation,
  nonStreaming,
  enabledThinking,
  maxRoundsPerRoute: 3,
  maxOutputTokensPerRequest: profile === 'auto' ? 8192 : 4096,
  concurrency: 2,
  results: [],
  cleanup: false
};
let app, base, cookie, token, user;
const idMap = new Map();
const mapped = (id) =>
  idMap.get(id) ??
  (() => {
    const v = newEntityId();
    idMap.set(id, v);
    return v;
  })();
const save = () =>
  writeFile(`${directory}/results-${suffix}.json`, JSON.stringify(report, null, 2), {
    mode: 0o600
  });
async function insert(table, row) {
  const cols = (
    await pool.query(
      'SELECT column_name,udt_name FROM information_schema.columns WHERE table_schema=$1 AND table_name=$2',
      [schema, table]
    )
  ).rows;
  const keys = Object.keys(row).filter((k) => cols.some((c) => c.column_name === k));
  await pool.query(
    `INSERT INTO "${table}" (${keys.map((k) => `"${k}"`).join(',')}) VALUES (${keys.map((_, i) => `$${i + 1}`).join(',')})`,
    keys.map((k) =>
      cols.find((c) => c.column_name === k).udt_name === 'jsonb' && row[k] !== null
        ? JSON.stringify(row[k])
        : row[k]
    )
  );
}
async function http(path, body, headers = { cookie }) {
  const r = await globalThis.fetch(`${base}${path}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...headers },
    body: JSON.stringify(body),
    signal: globalThis.AbortSignal.any([abort.signal, globalThis.AbortSignal.timeout(150000)])
  });
  const raw = await r.text();
  assert.ok(r.ok, `${path} HTTP ${r.status}: ${raw.slice(0, 1200)}`);
  return { response: r, raw };
}
async function runRoute(route) {
  const model = source.models.find((m) => m.id === route.model_catalog_id);
  const result = {
    model: model.model_id,
    protocol: route.protocol,
    sourceRouteId: route.id,
    testRouteId: mapped(route.id),
    requestProfile: profile,
    startedAt: new Date().toISOString(),
    rounds: [],
    passed: false
  };
  const proof = randomBytes(10).toString('hex'); // Synthetic tool result; not an entity or credential.
  const prompt =
    'Isolated acceptance test. First call acceptance_lookup with step=1. After receiving its result, call acceptance_lookup with step=2. After that result, answer exactly its final_code. Do not invent results or call tools in parallel.';
  const history = [{ role: 'user', content: prompt }];
  try {
    assert.ok(['openai.chat', 'openai.responses', 'anthropic.messages'].includes(route.protocol));
    for (let round = 1; round <= 3; round++) {
      abort.signal.throwIfAborted();
      const started = Date.now();
      const endpoint =
        route.protocol === 'anthropic.messages'
          ? '/api/gateway/anthropic/v1/messages'
          : route.protocol === 'openai.responses'
            ? '/api/gateway/v1/responses'
            : '/api/gateway/v1/chat/completions';
      const body = bodyFor(model.model_id, route.protocol, history, round, profile);
      if (nonStreaming) {
        body.stream = false;
        delete body.stream_options;
      }
      if (enabledThinking && route.protocol === 'anthropic.messages')
        body.thinking = { type: 'enabled', budget_tokens: 2048 };
      await writeFile(
        `${directory}/${suffix}-${route.id}-${round}.request.json`,
        JSON.stringify(body),
        { mode: 0o600 }
      );
      const { raw } = await http(endpoint, body, { authorization: `Bearer ${token}` });
      await writeFile(`${directory}/${suffix}-${route.id}-${round}.sse`, raw, { mode: 0o600 });
      const parsed = nonStreaming
        ? parseCompletion(raw, route.protocol)
        : parseStream(raw, route.protocol);
      result.rounds.push({
        round,
        elapsedMs: Date.now() - started,
        terminal: parsed.terminal,
        finishReason: parsed.finishReason,
        usage: parsed.usage,
        tools: parsed.tools,
        text: parsed.text
      });
      assert.ok(
        parsed.usage && Number(parsed.usage.output_tokens ?? parsed.usage.completion_tokens) > 0,
        'Missing output token usage'
      );
      if (round < 3) {
        assert.equal(parsed.tools.length, 1, 'Expected one tool call per round');
        const tool = parsed.tools[0];
        assert.equal(tool.name, 'acceptance_lookup');
        assert.equal(tool.args.step, round);
        const output = JSON.stringify(
          round === 1
            ? { next_step: 2, instruction: 'Call acceptance_lookup with step=2 now.' }
            : {
                final_code: `E2E_${proof}`,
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
        if (explicitContinuation)
          history.push({
            role: 'user',
            content:
              round === 1
                ? 'Step 1 is complete. Now call acceptance_lookup with step=2.'
                : 'Step 2 is complete. Do not call a tool. Reply with the final_code from the last tool result.'
          });
      } else {
        assert.equal(parsed.tools.length, 0);
        result.exactFinalAnswer = parsed.text.trim() === `E2E_${proof}`;
        result.reasoningInContent = parsed.text.includes('<think>');
        const visibleText = parsed.text.replace(/<think>[\s\S]*?<\/think>/g, '').trim();
        assert.ok(
          visibleText.includes(`E2E_${proof}`),
          'Final answer must contain the exact second tool result'
        );
      }
    }
    result.semanticPassed = true;
  } catch (e) {
    result.error = e.message;
  }
  // Receipt writes may finish just after the downstream HTTP body closes.
  for (let i = 0; i < 30; i++) {
    const bills = (
      await pool.query(
        `SELECT u.*,r.state AS reservation_state,r.actual_tokens,r.actual_cost,r.exchange_rate,r.pricing_snapshot FROM usage_events u LEFT JOIN monthly_quota_reservations r ON r.request_id=u.request_id AND r.tenant_id=u.tenant_id WHERE u.model_catalog_id=$1 AND u.protocol=$2 ORDER BY u.created_at`,
        [mapped(model.id), route.protocol]
      )
    ).rows;
    result.billing = bills;
    if (
      bills.length >= result.rounds.length &&
      bills.every((b) => b.reservation_state !== 'reserved')
    )
      break;
    await new Promise((r) => globalThis.setTimeout(r, 100));
  }
  try {
    if (result.semanticPassed) {
      assert.equal(result.billing.length, 3, 'Exactly three receipts required');
      for (let i = 0; i < result.billing.length; i++) {
        const b = result.billing[i];
        assert.equal(
          b.route_id,
          mapped(route.id),
          'Actual selected route must match the tested route'
        );
        assert.equal(b.status, 'succeeded');
        assert.equal(b.reservation_state, 'settled');
        assert.ok(b.total_tokens > 0);
        assert.equal(Number(b.actual_tokens), b.total_tokens);
        const cost = computeCostPicos(
          b.pricing_snapshot,
          {
            ...b.usage_detail,
            promptTokens: b.prompt_tokens,
            completionTokens: b.completion_tokens,
            totalTokens: b.total_tokens
          },
          {
            protocol: route.protocol,
            providerKey: source.providers.find((p) => p.id === route.provider_id).provider_key
          }
        );
        assert.ok(cost, 'Missing price');
        assert.equal(formatPicos(cost.picos), b.cost_decimal);
        // Ledger stores CNY settlement after the admission-time exchange rate.
        const expectedSettlement =
          (decimalToPicos(b.cost_decimal) * decimalToPicos(b.exchange_rate) + 500000000000n) /
          1000000000000n;
        assert.equal(decimalToPicos(b.actual_cost), expectedSettlement);
        const wire = wireUsageCounts(result.rounds[i].usage, route.protocol);
        assert.equal(b.completion_tokens, wire.output, 'Wire output tokens equal ledger');
        assert.equal(b.prompt_tokens, wire.input, 'Wire input/cache tokens equal ledger');
        assert.equal(b.total_tokens, wire.total, 'Wire total tokens equal ledger');
      }
      result.billingPassed = true;
      result.passed = true;
    }
  } catch (e) {
    result.error = `${result.error ?? ''} Billing: ${e.message}`;
  }
  result.endedAt = new Date().toISOString();
  report.results.push(result);
  await save();
  console.log(
    JSON.stringify({
      model: result.model,
      protocol: result.protocol,
      passed: result.passed,
      rounds: result.rounds.length,
      error: result.error
    })
  );
}
try {
  await mkdir(artifacts, { mode: 0o700 });
  await migrate(pool, 'migrations', schema);
  ({ app } = await buildApp(
    configSchema.parse({
      database,
      secrets,
      artifacts: { directory: artifacts },
      identity: { cookieName: schema },
      logging: { level: 'silent' }
    })
  ));
  await app.listen({ host: '127.0.0.1', port: 0 });
  base = `http://127.0.0.1:${app.server.address().port}`;
  const registration = await http(
    '/api/v1/auth/register',
    { email: 'protocol-e2e@example.test', password: randomBytes(32).toString('base64url') },
    {}
  );
  cookie = registration.response.headers.get('set-cookie').split(';')[0];
  user = (
    await pool.query('SELECT id,tenant_id FROM identity_users WHERE email=$1', [
      'protocol-e2e@example.test'
    ])
  ).rows[0];
  for (const p of source.providers)
    await insert('model_providers', {
      ...p,
      id: mapped(p.id),
      tenant_id: user.tenant_id,
      owner_user_id: null
    });
  for (const m of source.models) {
    await insert('models', {
      ...m,
      id: mapped(m.id),
      tenant_id: user.tenant_id,
      provider_id: mapped(m.provider_id),
      owner_user_id: null
    });
    await insert('model_grants', {
      id: newEntityId(),
      tenant_id: user.tenant_id,
      model_catalog_id: mapped(m.id),
      scope: 'tenant',
      subject_id: user.tenant_id,
      status: 'active',
      created_at: new Date()
    });
  }
  for (const r of source.routes)
    await insert('model_routes', {
      ...r,
      id: mapped(r.id),
      tenant_id: user.tenant_id,
      provider_id: mapped(r.provider_id),
      model_catalog_id: mapped(r.model_catalog_id)
    });
  for (const r of source.rates) await insert('billing_currency_rates', r);
  await pool.query(
    'INSERT INTO tenant_quotas(tenant_id,monthly_token_limit,monthly_cost_limit,member_monthly_token_limit,member_monthly_cost_limit) VALUES ($1,100000000,10000,100000000,10000)',
    [user.tenant_id]
  );
  token = JSON.parse(
    (await http('/api/self/v1/gateway/api-keys', { name: 'Isolated protocol acceptance' })).raw
  ).token;
  assert.ok(token);
  const routes = source.routes.filter(
    (r) =>
      selection === 'all' ||
      selection.split(',').includes(r.id) ||
      selection.split(',').includes(source.models.find((m) => m.id === r.model_catalog_id).model_id)
  );
  assert.ok(routes.length);
  report.expectedRoutes = routes.length;
  let cursor = 0;
  await Promise.all(
    Array.from({ length: 2 }, async () => {
      while (cursor < routes.length && !abort.signal.aborted) await runRoute(routes[cursor++]);
    })
  );
  report.ledger = (
    await pool.query(
      `SELECT q.subject_type,q.used_tokens,q.used_cost,q.reserved_tokens,q.reserved_cost,COALESCE(sum(r.actual_tokens) FILTER(WHERE r.state='settled'),0)::text AS expected_tokens,COALESCE(sum(r.actual_cost) FILTER(WHERE r.state='settled'),0)::text AS expected_cost FROM monthly_quotas q LEFT JOIN monthly_quota_reservation_subjects s ON s.quota_id=q.id LEFT JOIN monthly_quota_reservations r ON r.id=s.reservation_id GROUP BY q.id ORDER BY q.subject_type`
    )
  ).rows;
  report.ledgerReconciled =
    report.ledger.length > 0 &&
    report.ledger.every(
      (q) =>
        BigInt(q.used_tokens) === BigInt(q.expected_tokens) &&
        decimalToPicos(q.used_cost) === decimalToPicos(q.expected_cost)
    );
  report.reservations = (
    await pool.query(
      'SELECT state,count(*)::int AS count FROM monthly_quota_reservations GROUP BY state'
    )
  ).rows;
  report.passed =
    report.results.length === routes.length &&
    report.results.every((r) => r.passed) &&
    report.ledgerReconciled;
} catch (e) {
  report.fatal = e.stack;
  process.exitCode = 1;
} finally {
  await app?.close();
  try {
    await pool.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
    await rm(artifacts, { recursive: true, force: true });
    report.cleanup = true;
  } finally {
    await pool.end();
    process.removeListener('SIGINT', stop);
    process.removeListener('SIGTERM', stop);
    report.endedAt = new Date().toISOString();
    await save();
  }
}
console.log(
  JSON.stringify({
    complete: true,
    passed: report.passed,
    cleanup: report.cleanup,
    results: report.results.length,
    fatal: report.fatal
  })
);
