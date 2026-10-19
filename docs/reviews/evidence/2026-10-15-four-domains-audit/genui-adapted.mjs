// Real API, model gateway, execution ledger and GenUI owners in disposable TEST data.
// The local deterministic provider emits protocol calls; no external model or shared data.
import assert from 'node:assert/strict';
import { Buffer } from 'node:buffer';
import { createServer } from 'node:http';
import { randomBytes } from 'node:crypto';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { loadConfig, configSchema } from '@keeco/config';
import { createPool, migrate } from '@keeco/storage';
import { buildApp } from '../../../../apps/api/dist/app.js';

mkdirSync('.local/four-domains-audit', { recursive: true });
const browser = false; // Audit reproducer deliberately has no browser/manual-wait mode.
const schema = 'fdaudit_genui_' + randomBytes(8).toString('hex');
const directory = mkdtempSync(resolve(tmpdir(), 'keeco-genui-loop-'));
const token = randomBytes(32).toString('base64url');
const email = 'genui-loop@example.test',
  password = 'Genui-loop-isolated-123';
const report = { deterministicProvider: true, schema, checks: {}, modelRequests: 0 };
let pool, app, closing, cookie, modelId;
const steps = new Map();
const model = createServer((request, response) => {
  void (async () => {
    assert.equal(request.headers.authorization, 'Bearer ' + token);
    assert.equal(request.url, '/v1/chat/completions');
    const chunks = [];
    for await (const chunk of request) chunks.push(chunk);
    const body = JSON.parse(Buffer.concat(chunks).toString());
    assert.ok(++report.modelRequests <= 100, 'deterministic model call budget exceeded');
    const tools = body.tools?.map((entry) => entry.function) ?? [];
    let tool, args;
    if (tools.length) {
      const input = (
        await pool.query(
          "SELECT id,content FROM session_inputs WHERE actor_type='human' OR actor_id LIKE 'surface:%' ORDER BY created_at DESC LIMIT 1"
        )
      ).rows[0];
      const text =
        typeof input?.content === 'string' ? input.content : (input?.content?.text ?? '');
      if (text.includes('我的回答是')) {
        assert.ok(
          JSON.stringify(body.messages).includes('我的回答是'),
          'human answer missing from actual model context'
        );
        report.checks.answerVisibleToModel = true;
      }
      const step = steps.get(input.id) ?? 0;
      steps.set(input.id, step + 1);
      let prefix = 'Finalize this request';
      args = {
        status: 'completed',
        summary: text.includes('我的回答是')
          ? '收到，你的回答已用于本次会话。'
          : '本次操作已完成，请查看消息中的交互内容。'
      };
      if (step === 0) {
        if (text.includes('百度')) {
          prefix = 'Publish a registered GenUI card';
          args = { protocol: 'baidu.search', version: '1.0.0', data: { query: '生成式 UI' } };
        } else if (text.includes('信息收集') || text.includes('了解你的需要')) {
          prefix = 'Publish a registered GenUI card';
          args = {
            protocol: 'user.prompt',
            version: '1.0.0',
            data: { question: '你希望这次回答采用哪种方式？', choices: ['先给结论', '展开解释'] }
          };
        } else if (text.includes('持久提问')) {
          prefix = 'Ask a durable question';
          args = { question: '本次示例使用哪种语言？', options: ['TypeScript', 'JavaScript'] };
        } else if (text.includes('授权') || text.includes('拒绝')) {
          prefix = 'Update the existing Markdown memory';
          args = {
            intent: 'explicit',
            scope: 'personal',
            text: text.includes('拒绝') ? '不应写入的拒绝样本' : 'GenUI 隔离验收：回答先给结论。'
          };
        }
      }
      tool = tools.find((entry) => entry.description?.startsWith(prefix));
      if (!tool) {
        tool = tools.find((entry) => entry.description?.startsWith('Search approved tools'));
        assert.ok(tool, 'missing discovery tool for: ' + prefix);
        const names =
          prefix === 'Publish a registered GenUI card'
            ? ['genui.publish']
            : prefix === 'Update the existing Markdown memory'
              ? ['memory.write']
              : ['agent.finish'];
        args = { names };
        steps.set(input.id, step);
        report.checks.discoveryUsed = true;
      }
    }
    const message = tool
      ? {
          role: 'assistant',
          tool_calls: [
            {
              index: 0,
              id: 'external-genui-call-' + report.modelRequests,
              type: 'function',
              function: { name: tool.name, arguments: JSON.stringify(args) }
            }
          ]
        }
      : { role: 'assistant', content: 'GenUI 闭环验收' };
    const usage = { prompt_tokens: 80, completion_tokens: 40, total_tokens: 120 };
    response.writeHead(200, {
      'content-type': body.stream ? 'text/event-stream' : 'application/json'
    });
    if (body.stream) {
      for (const [delta, finish, metering] of [
        [message, null, undefined],
        [{}, tool ? 'tool_calls' : 'stop', usage]
      ])
        response.write(
          'data: ' +
            JSON.stringify({
              id: 'genui-test-response',
              model: 'genui-loop',
              choices: [{ index: 0, delta, finish_reason: finish }],
              ...(metering ? { usage: metering } : {})
            }) +
            '\n\n'
        );
      response.end('data: [DONE]\n\n');
    } else
      response.end(
        JSON.stringify({
          id: 'genui-test-response',
          model: 'genui-loop',
          choices: [{ index: 0, message, finish_reason: tool ? 'tool_calls' : 'stop' }],
          usage
        })
      );
  })().catch((error) => {
    console.error(error.message);
    if (response.headersSent) response.destroy();
    else {
      response.writeHead(500);
      response.end(JSON.stringify({ error: { message: error.message } }));
    }
  });
});

async function close() {
  if (closing) return closing;
  closing = (async () => {
    try {
      try {
        if (pool) {
          report.calls = (
            await pool.query(
              'SELECT capability_id,status,approval FROM agent_calls ORDER BY created_at'
            )
          ).rows.map((row) => ({
            capability: row.capability_id,
            status: row.status,
            approval: row.approval?.status
          }));
          report.surfaces = (
            await pool.query('SELECT renderer_key,data_revision FROM session_surfaces')
          ).rows;
          report.runs = (await pool.query('SELECT status FROM agent_runs')).rows;
        }
      } finally {
        await app?.close();
      }
    } finally {
      try {
        if (pool) await pool.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
      } finally {
        await pool?.end();
        model.closeAllConnections();
        if (model.listening) await new Promise((done) => model.close(done));
        rmSync(directory, { recursive: true, force: true });
        report.cleaned = true;
        writeFileSync(
          browser
            ? '.local/genui-loop-browser.json'
            : '.local/four-domains-audit/genui-adapted-result.json',
          JSON.stringify(report, null, 2) + '\n'
        );
        console.log(JSON.stringify({ cleaned: true, schema, checks: report.checks }));
      }
    }
  })();
  return closing;
}
for (const signal of ['SIGINT', 'SIGTERM'])
  process.once(signal, () => void close().then(() => process.exit(0)));
process.once('uncaughtException', (error) => {
  console.error(error);
  void close().finally(() => process.exit(1));
});
async function request(method, url, payload, expected = 200) {
  const response = await app.inject({
    method,
    url,
    headers: cookie ? { cookie } : {},
    ...(payload === undefined ? {} : { payload })
  });
  if (expected === null) return response;
  assert.ok(
    response.statusCode >= 200 && response.statusCode < 300,
    `${url}: ${response.statusCode} ${response.body}`
  );
  return response.json();
}
async function until(check, name) {
  for (let i = 0; i < 160; i++) {
    const value = await check();
    if (value) return value;
    await delay(250);
  }
  throw Error(
    'Timed out: ' +
      name +
      ' ' +
      JSON.stringify((await pool.query('SELECT status,failure FROM agent_runs')).rows)
  );
}
async function submit(text, sessionId) {
  const draft = await request('POST', '/api/v1/session-drafts', {});
  return request('POST', '/api/v1/session-inputs', {
    ...(sessionId ? { sessionId } : {}),
    submissionToken: draft.submissionToken,
    kind: 'advance',
    text,
    modelId
  });
}
async function settled(sessionId) {
  return until(async () => {
    const rows = (
      await pool.query('SELECT status FROM agent_runs WHERE session_id=$1', [sessionId])
    ).rows;
    return (
      rows.length &&
      rows.every((row) => ['succeeded', 'failed', 'cancelled'].includes(row.status)) &&
      rows
    );
  }, 'terminal run');
}
async function card(sessionId, protocol) {
  return until(async () => {
    const row = (
      await pool.query(
        'SELECT surface_id FROM session_surfaces WHERE session_id=$1 AND renderer_key=$2',
        [sessionId, 'genui:' + protocol]
      )
    ).rows[0];
    return row && (await request('GET', '/api/v1/genui/surfaces/' + row.surface_id)).surface;
  }, 'published card');
}
async function pending(sessionId) {
  return until(
    async () =>
      (
        await pool.query(
          "SELECT c.id,c.run_id,c.capability_id,c.approval FROM agent_calls c JOIN agent_runs r ON r.id=c.run_id WHERE r.session_id=$1 AND c.approval->>'status'='pending'",
          [sessionId]
        )
      ).rows[0],
    'pending permission'
  );
}
try {
  const loaded = await loadConfig('.local/test-database.yaml');
  assert.ok(loaded.database, 'Dedicated TEST database required');
  const daily = await loadConfig('config/local.yaml');
  const dbIdentity = (config) => {
    const url = new URL(config.connectionString);
    return [url.hostname, url.port || '5432', url.pathname].join('|');
  };
  assert.ok(
    daily.database && dbIdentity(loaded.database) !== dbIdentity(daily.database),
    'Refusing a TEST database that matches the daily database'
  );
  pool = createPool({ ...loaded.database, schema }, () => {});
  await migrate(pool, resolve('migrations'), schema);
  await new Promise((done) => model.listen(0, '127.0.0.1', done));
  app = (
    await buildApp(
      configSchema.parse({
        database: { ...loaded.database, schema },
        artifacts: { directory },
        identity: { cookieName: 'keeco_' + schema },
        secrets: { masterKey: randomBytes(32).toString('base64') },
        dev: { ui: { upstream: 'http://127.0.0.1:5173' } },
        logging: { level: 'silent' }
      })
    )
  ).app;
  const registration = await request('POST', '/api/v1/auth/register', { email, password }, null);
  assert.equal(registration.statusCode, 201, registration.body);
  const rawCookie = registration.headers['set-cookie'];
  cookie = (Array.isArray(rawCookie) ? rawCookie : [rawCookie])
    .map((value) => value.split(';')[0])
    .join('; ');
  const provider = (
    await request('POST', '/api/v1/model-providers?scope=own', {
      providerKey: 'genui-loop',
      name: 'GenUI 隔离验收',
      baseUrl: `http://127.0.0.1:${model.address().port}/v1`,
      apiKey: token
    })
  ).data;
  const modelRecord = (
    await request('POST', '/api/v1/models?scope=own', {
      providerId: provider.id,
      modelId: 'genui-loop',
      upstreamModelId: 'genui-loop',
      displayName: 'GenUI 隔离模型',
      protocol: 'openai.chat'
    })
  ).data;
  modelId = modelRecord.id;
  await app.listen({ host: '127.0.0.1', port: browser ? 4324 : 0 });
  console.log(
    JSON.stringify({
      ready: true,
      url: `http://127.0.0.1:${app.server.address().port}/market/genui`,
      schema,
      directory,
      modelId
    })
  );
  if (!browser) {
    assert.equal((await app.inject('/api/v1/genui/protocols')).statusCode, 401);
    const catalog = await request('GET', '/api/v1/genui/protocols');
    assert.ok(catalog.items.some((item) => item.protocol === 'baidu.search'));
    const baidu = await submit('请生成百度一下卡片');
    const search = await card(baidu.sessionId, 'baidu.search@1.0.0');
    assert.equal(search.components[0].query, '生成式 UI');
    assert.ok((await settled(baidu.sessionId)).every((row) => row.status === 'succeeded'));
    const items = await request('GET', `/api/v1/sessions/${baidu.sessionId}/items`);
    assert.ok(JSON.stringify(items).includes(search.surfaceId));
    report.checks.modelToPersistedMessageCard = true;
    const info = await submit('请生成信息收集卡片');
    const prompt = await card(info.sessionId, 'user.prompt@1.0.0');
    await settled(info.sessionId);
    const answerText = '关于“你希望这次回答采用哪种方式？”，我的回答是：先给结论';
    const action = {
      actionKey: 'session.input',
      actionToken: prompt.actions[0].actionToken,
      baseDataRevision: prompt.dataRevision,
      params: { text: answerText }
    };
    const answer = await request(
      'POST',
      `/api/v1/genui/surfaces/${prompt.surfaceId}/actions`,
      action
    );
    assert.equal(answer.result.outcome, 'accepted');
    await until(
      async () =>
        Number(
          (
            await pool.query('SELECT count(*) FROM agent_runs WHERE session_id=$1', [
              info.sessionId
            ])
          ).rows[0].count
        ) >= 2,
      'answer continuation'
    );
    await settled(info.sessionId);
    const repeated = await request(
      'POST',
      `/api/v1/genui/surfaces/${prompt.surfaceId}/actions`,
      action
    );
    assert.equal(repeated.result.inputRef, answer.result.inputRef);
    assert.equal(
      Number(
        (
          await pool.query(
            "SELECT count(*) FROM session_inputs WHERE session_id=$1 AND (content->>'text'=$2 OR content=to_jsonb($2::text))",
            [info.sessionId, answerText]
          )
        ).rows[0].count
      ),
      1
    );
    assert.equal(
      Number(
        (await pool.query('SELECT count(*) FROM memory_records WHERE NOT deleted')).rows[0].count
      ),
      0
    );
    report.checks.informationAnswerContinuationAndReplay = true;
    const asked = await submit('请做一次持久提问');
    const question = await until(
      async () =>
        (await request('GET', `/api/v1/sessions/${asked.sessionId}/questions`)).questions[0],
      'durable question'
    );
    const answered = await request(
      'POST',
      `/api/v1/genui/sessions/${asked.sessionId}/questions/${encodeURIComponent(question.questionId)}/answers`,
      { answer: 'TypeScript', followUp: true }
    );
    assert.ok(answered.followUpInputId, JSON.stringify(answered));
    await until(
      async () =>
        Number(
          (
            await pool.query('SELECT count(*) FROM agent_runs WHERE session_id=$1', [
              asked.sessionId
            ])
          ).rows[0].count
        ) >= 2,
      'question continuation'
    );
    await settled(asked.sessionId);
    const savedQuestion = (await request('GET', `/api/v1/sessions/${asked.sessionId}/questions`))
      .questions[0];
    assert.equal(savedQuestion.status, 'answered');
    assert.equal(savedQuestion.answer, 'TypeScript');
    const answerEvent = (
      await pool.query(
        "SELECT payload FROM session_events WHERE session_id=$1 AND type='input.accepted' AND payload->>'inputId'=$2",
        [asked.sessionId, answered.followUpInputId]
      )
    ).rows[0];
    assert.equal(answerEvent.payload.origin, 'question-answer');
    assert.equal(answerEvent.payload.questionId, question.questionId);
    report.checks.answerContinuationHasDistinctOrigin = true;
    report.checks.durableQuestionContinuation = true;
    for (const decision of ['approved', 'rejected']) {
      const started = await submit(
        decision === 'approved' ? '测试授权：请记住回答先给结论' : '测试拒绝：不要记住这个样本'
      );
      const call = await pending(started.sessionId);
      assert.equal(call.capability_id, 'memory.write');
      const path = `/api/v1/genui/runs/${call.run_id}/permissions/${call.id}`;
      const stale = await request('POST', path, { requestDigest: 'stale', decision }, null);
      assert.ok(stale.statusCode >= 400);
      await request('POST', path, { requestDigest: call.approval.requestDigest, decision });
      await settled(started.sessionId);
      const current = (
        await pool.query('SELECT status,approval,error FROM agent_calls WHERE id=$1', [call.id])
      ).rows[0];
      assert.equal(current.approval.status, decision);
      assert.equal(current.status, decision === 'approved' ? 'succeeded' : 'failed');
      if (decision === 'rejected') assert.equal(current.error.code, 'tool_approval_rejected');
      const memory = (await pool.query('SELECT body FROM memory_records WHERE NOT deleted')).rows;
      assert.ok(memory.some((row) => row.body.includes('回答先给结论')));
      assert.ok(memory.every((row) => !row.body.includes('不应写入')));
      report.checks[decision + 'Permission'] = true;
    }
    const allRuns = (await pool.query('SELECT status FROM agent_runs')).rows;
    assert.ok(allRuns.every((run) => run.status === 'succeeded'));
    report.checks.allRunsConverged = allRuns.length;
    await close();
  }
} catch (error) {
  console.error(error);
  report.error = error.message;
  await close();
  process.exitCode = 1;
}
