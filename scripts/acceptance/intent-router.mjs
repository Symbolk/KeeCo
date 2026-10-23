// Real API, model gateway, Cordis tools and PostgreSQL; deterministic model protocol only.
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { randomBytes } from 'node:crypto';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { configSchema, loadConfig } from '@keeco/config';
import { createPool, migrate } from '@keeco/storage';
import { _newEntityId } from '@keeco/ids';
import { h2hAllows } from '@keeco/contracts';
import { buildApp } from '../../apps/api/dist/app.js';
const schema = 'intent_test_' + randomBytes(8).toString('hex');
const directory = mkdtempSync(resolve(tmpdir(), 'keeco-intent-'));
const browser = process.argv.includes('--browser');
const report = {
  passed: false,
  deterministicProtocol: true,
  cases: [],
  requests: 0,
  cleaned: false
};
let app, pool, activeCase, emitted, closing, cookie, modelId, companion, project;
const token = randomBytes(32).toString('hex');
const model = createServer((request, response) => {
  void (async () => {
    assert.equal(request.headers.authorization, 'Bearer ' + token);
    const chunks = [];
    for await (const chunk of request) chunks.push(chunk);
    const body = JSON.parse(Buffer.concat(chunks).toString());
    assert.ok(++report.requests <= 70, 'request budget');
    const tools = body.tools?.map((t) => t.function) ?? [];
    let tool, args;
    if (tools.length && activeCase && !emitted) {
      tool = tools.find((t) => t.description?.startsWith('When the user wants to create/open'));
      assert.ok(tool, 'intent.suggest must be visible to the real model');
      args = activeCase;
      emitted = true;
    } else if (tools.length) {
      tool = tools.find((t) => t.description?.startsWith('Finalize this request'));
      args = { status: 'completed', summary: '可以选择下面的建议，点击前不会创建或跳转。' };
    }
    const message = tool
      ? {
          role: 'assistant',
          tool_calls: [
            {
              index: 0,
              id: 'intent-protocol-' + report.requests,
              type: 'function',
              function: { name: tool.name, arguments: JSON.stringify(args) }
            }
          ]
        }
      : { role: 'assistant', content: tools.length ? '建议已展示。' : '路由验收' };
    const finish = tool ? 'tool_calls' : 'stop',
      usage = { prompt_tokens: 100, completion_tokens: 30, total_tokens: 130 };
    response.writeHead(200, {
      'content-type': body.stream ? 'text/event-stream' : 'application/json'
    });
    if (body.stream) {
      for (const [delta, finish_reason, metering] of [
        [message, null, null],
        [{}, finish, usage]
      ])
        response.write(
          'data: ' +
            JSON.stringify({
              id: 'intent-protocol',
              model: 'intent-test',
              object: 'chat.completion.chunk',
              choices: [{ index: 0, delta, finish_reason }],
              ...(metering ? { usage: metering } : {})
            }) +
            '\n\n'
        );
      response.end('data: [DONE]\n\n');
    } else
      response.end(
        JSON.stringify({
          id: 'intent-protocol',
          model: 'intent-test',
          choices: [{ index: 0, message, finish_reason: finish }],
          usage
        })
      );
  })().catch((error) => {
    response.writeHead(500, { 'content-type': 'application/json' });
    response.end(JSON.stringify({ error: { message: error.message } }));
  });
});
async function cleanup() {
  return (closing ??= (async () => {
    try {
      await app?.close();
    } finally {
      try {
        if (pool) await pool.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
      } finally {
        await pool?.end();
        model.closeAllConnections();
        if (model.listening) await new Promise((r) => model.close(r));
        rmSync(directory, { recursive: true, force: true });
        report.cleaned = true;
        writeFileSync(
          '.local/intent-router-acceptance.json',
          JSON.stringify(report, null, 2) + '\n'
        );
        console.log(JSON.stringify({ cleaned: true, schema }));
      }
    }
  })());
}
for (const signal of ['SIGINT', 'SIGTERM'])
  process.once(signal, () => void cleanup().then(() => process.exit(0)));
async function request(method, url, payload, overrideCookie = cookie) {
  const response = await app.inject({
    method,
    url,
    headers: { cookie: overrideCookie },
    ...(payload === undefined ? {} : { payload })
  });
  assert.ok(response.statusCode < 300, `${method} ${url}: ${response.statusCode} ${response.body}`);
  return response.json();
}
async function counts() {
  return (
    await pool.query(
      'SELECT (SELECT count(*)::int FROM projects) AS projects,(SELECT count(*)::int FROM sessions) AS sessions,(SELECT count(*)::int FROM session_inputs) AS inputs'
    )
  ).rows[0];
}
async function suggest(label, input, source = {}) {
  activeCase = input;
  emitted = false;
  const before = await counts();
  const draft = await request('POST', '/api/v1/session-drafts', {});
  const accepted = await request('POST', '/api/v1/session-inputs', {
    ...source,
    submissionToken: draft.submissionToken,
    kind: 'advance',
    text: label,
    modelId
  });
  const sessionId = accepted.sessionId;
  let done = false;
  for (let i = 0; i < 160; i++) {
    await delay(200);
    const run = (
      await pool.query(
        'SELECT status,failure,binding FROM agent_runs WHERE session_id=$1 ORDER BY created_at DESC LIMIT 1',
        [sessionId]
      )
    ).rows[0];
    if (run && ['failed', 'canceled'].includes(run.status))
      throw Error(label + ': ' + JSON.stringify(run.failure));
    if (run?.status === 'succeeded') {
      done = true;
      if (sessionId === companion.sessionId)
        assert.ok(
          run.binding.tools.every((t) => h2hAllows(t.capability)),
          'h2h tool ceiling'
        );
      break;
    }
  }
  assert.ok(done, label + ' settled');
  const row = (
    await pool.query(
      'SELECT * FROM intent_suggestions WHERE source_session_id=$1 ORDER BY created_at DESC LIMIT 1',
      [sessionId]
    )
  ).rows[0];
  if (!row) {
    console.error(
      JSON.stringify({
        calls: (
          await pool.query(
            'SELECT capability_id,status,result,error FROM agent_calls WHERE run_id IN (SELECT id FROM agent_runs WHERE session_id=$1)',
            [sessionId]
          )
        ).rows,
        correlations: (
          await pool.query(
            'SELECT provider_or_tool,receipt FROM agent_call_correlations WHERE run_id IN (SELECT id FROM agent_runs WHERE session_id=$1)',
            [sessionId]
          )
        ).rows
      })
    );
  }
  assert.ok(row, label + ' suggestion persisted');
  const after = await counts();
  assert.equal(after.projects, before.projects, 'suggestion cannot create a project');
  assert.equal(
    after.sessions,
    before.sessions + (source.sessionId ? 0 : 1),
    'only source session can be created'
  );
  assert.equal(after.inputs, before.inputs + 1, 'no target messages');
  const { suggestion } = await request('GET', '/api/v1/intent-suggestions/' + row.id);
  const detail = await request('GET', '/api/v1/sessions/' + sessionId);
  const surfaces = await pool.query(
    'SELECT surface_id,components FROM session_surfaces WHERE session_id=$1',
    [sessionId]
  );
  assert.ok(
    surfaces.rows.some((s) =>
      s.components.some((c) => c.component === 'intent_suggestion' && c.suggestionId === row.id)
    ),
    'published actual GenUI'
  );
  report.cases.push({
    label,
    sessionId,
    suggestionId: row.id,
    candidates: suggestion.candidates.length,
    noTargetEffectsBeforeClick: true
  });
  return { suggestion, sessionId, detail };
}
try {
  const loaded = await loadConfig('.local/test-database.yaml');
  assert.ok(loaded.database, 'dedicated TEST configuration required');
  pool = createPool({ ...loaded.database, schema }, () => {});
  const daily = (await loadConfig('config/local.yaml')).database;
  const databaseEndpoint = (c) => {
    const u = new URL(c.connectionString);
    return u.hostname + ':' + (u.port || '5432') + u.pathname;
  };
  assert.ok(
    !daily || databaseEndpoint(daily) !== databaseEndpoint(loaded.database),
    'TEST database must differ from daily database, not merely schema'
  );
  await migrate(pool, resolve('migrations'), schema);
  await new Promise((r) => model.listen(0, '127.0.0.1', r));
  const built = await buildApp(
    configSchema.parse({
      database: { ...loaded.database, schema },
      artifacts: { directory },
      identity: { cookieName: 'keeco_' + schema },
      dev: { ui: { upstream: 'http://127.0.0.1:5173' } },
      secrets: { masterKey: randomBytes(32).toString('base64') },
      logging: { level: 'silent' }
    })
  );
  app = built.app;
  async function register(email) {
    const r = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/register',
      payload: { email, password: 'Intent-isolated-test-123' }
    });
    assert.equal(r.statusCode, 201, r.body);
    const raw = r.headers['set-cookie'];
    return (Array.isArray(raw) ? raw[0] : raw).split(';')[0];
  }
  cookie = await register('intent-owner@example.test');
  const otherCookie = await register('intent-other@example.test');
  const provider = (
    await request('POST', '/api/v1/model-providers?scope=own', {
      providerKey: 'intent-test',
      name: '隔离意图模型',
      baseUrl: `http://127.0.0.1:${model.address().port}/v1`,
      apiKey: token
    })
  ).data;
  modelId = (
    await request('POST', '/api/v1/models?scope=own', {
      providerId: provider.id,
      modelId: 'intent-test',
      upstreamModelId: 'intent-test',
      name: { zh: '隔离意图模型' },
      protocol: 'openai.chat'
    })
  ).data.id;
  companion = (await request('POST', '/api/v1/personal-companion', {})).companion;
  project = (
    await request('POST', '/api/v1/projects', {
      name: '学习计划',
      description: '持续学习',
      commandKey: 'intent-initial-project'
    })
  ).project;
  const h2h = await suggest(
    '交心：建议建立学习项目',
    { kind: 'new_project', projectName: '摄影练习', description: '三个月练习' },
    { sessionId: companion.sessionId }
  );
  const endpoint = '/api/v1/intent-suggestions/' + h2h.suggestion.id + '/resolve';
  assert.equal(
    (
      await app.inject({
        method: 'POST',
        url: endpoint,
        headers: { cookie: otherCookie },
        payload: { candidate: 0, summary: '' }
      })
    ).statusCode,
    404
  );
  const beforeCreate = await counts();
  const chosen = { candidate: 0, summary: '', name: '摄影成长', description: '每周练习' };
  const results = await Promise.all([
    request('POST', endpoint, chosen),
    request('POST', endpoint, chosen)
  ]);
  assert.deepEqual(results[0], results[1]);
  assert.equal((await counts()).projects, beforeCreate.projects + 1);
  assert.equal(
    (await counts()).inputs,
    beforeCreate.inputs,
    'click creates project but sends no message'
  );
  assert.equal(
    (
      await app.inject({
        method: 'POST',
        url: endpoint,
        headers: { cookie },
        payload: { ...chosen, name: '改名重放' }
      })
    ).statusCode,
    409
  );
  const desktop = await suggest('桌面主页：建议打开学习计划', {
    kind: 'open_project',
    query: '学习计划'
  });
  assert.equal(desktop.suggestion.candidates[0].id, project.id);
  const beforeOpen = await counts();
  const opened = await request(
    'POST',
    '/api/v1/intent-suggestions/' + desktop.suggestion.id + '/resolve',
    { candidate: 0, summary: '' }
  );
  assert.equal(opened.destination.id, project.id);
  assert.deepEqual(await counts(), beforeOpen);
  const inProject = await suggest(
    '项目内：另开一个对话继续',
    { kind: 'new_session', summary: '讨论本周学习进展' },
    { projectId: project.id }
  );
  assert.equal(inProject.suggestion.candidates[0].projectId, project.id);
  const next = await request(
    'POST',
    '/api/v1/intent-suggestions/' + inProject.suggestion.id + '/resolve',
    { candidate: 0, summary: '修改后的学习摘要' }
  );
  assert.deepEqual(next.destination, {
    kind: 'session_draft',
    projectId: project.id,
    summary: '修改后的学习摘要'
  });
  const existing = await suggest(
    '交心：打开之前的讨论',
    { kind: 'open_session', targetId: desktop.sessionId, summary: '只带入这一句' },
    { sessionId: companion.sessionId }
  );
  const resumed = await request(
    'POST',
    '/api/v1/intent-suggestions/' + existing.suggestion.id + '/resolve',
    { candidate: 0, summary: '编辑后的摘要' }
  );
  assert.equal(resumed.destination.id, desktop.sessionId);
  // The saved summary is private to the readable source input, even after resolution.
  await pool.query(
    'UPDATE session_memberships SET history_grant=false,history_from_input_seq=10000 WHERE session_id=$1',
    [companion.sessionId]
  );
  assert.equal(
    (
      await app.inject({
        method: 'GET',
        url: '/api/v1/intent-suggestions/' + existing.suggestion.id,
        headers: { cookie }
      })
    ).statusCode,
    404
  );
  await pool.query(
    'UPDATE session_memberships SET history_grant=true,history_from_input_seq=0 WHERE session_id=$1',
    [companion.sessionId]
  );
  await request('POST', '/api/v1/projects', {
    name: '学习计划',
    description: '另一个同名项目',
    commandKey: 'intent-ambiguous-project'
  });
  const ambiguous = await suggest(
    '普通会话：打开同名学习计划',
    { kind: 'open_project', query: '学习计划' },
    { sessionId: desktop.sessionId }
  );
  assert.equal(ambiguous.suggestion.candidates.length, 2, 'ambiguous targets stay human choices');
  const outside = await suggest(
    '项目内：另开项目外的独立对话',
    { kind: 'new_session', outsideProject: true },
    { sessionId: inProject.sessionId }
  );
  assert.equal(outside.suggestion.candidates[0].projectId, undefined);
  const outsideDestination = await request(
    'POST',
    '/api/v1/intent-suggestions/' + outside.suggestion.id + '/resolve',
    { candidate: 0, summary: '' }
  );
  assert.deepEqual(outsideDestination.destination, { kind: 'session_draft', summary: '' });
  const empty = await suggest(
    '普通会话：查找不存在的项目',
    { kind: 'open_project', query: '不存在的项目名称' },
    { sessionId: desktop.sessionId }
  );
  assert.equal(empty.suggestion.candidates.length, 0);
  const expiry = await suggest(
    '普通会话：准备独立对话',
    { kind: 'new_session', summary: '到新对话继续' },
    { sessionId: desktop.sessionId }
  );
  await pool.query(
    "UPDATE intent_suggestions SET expires_at=now()-interval '1 second' WHERE id=$1",
    [expiry.suggestion.id]
  );
  assert.equal(
    (
      await app.inject({
        method: 'POST',
        url: '/api/v1/intent-suggestions/' + expiry.suggestion.id + '/resolve',
        headers: { cookie },
        payload: { candidate: 0, summary: '' }
      })
    ).statusCode,
    409
  );
  const revoked = await suggest(
    '项目内：建议打开当前项目',
    { kind: 'open_project', targetId: project.id },
    { sessionId: inProject.sessionId }
  );
  await request('POST', '/api/v1/projects/' + project.id + '/update', {
    expectedRevision: project.revision,
    name: project.name,
    description: project.description,
    lifecycle: 'archived'
  });
  assert.equal(
    (
      await app.inject({
        method: 'POST',
        url: '/api/v1/intent-suggestions/' + revoked.suggestion.id + '/resolve',
        headers: { cookie },
        payload: { candidate: 0, summary: '' }
      })
    ).statusCode,
    404
  );
  // Existing broad bindings cannot resume inside H2H after the new ceiling takes effect.
  const hrun = (
    await pool.query(
      'SELECT id,binding FROM agent_runs WHERE session_id=$1 ORDER BY created_at DESC LIMIT 1',
      [companion.sessionId]
    )
  ).rows[0];
  const { revalidateSessionRun } =
    await import('../../packages/agent-runtime/dist/store/session-authorization.js');
  const mutated = {
    ...hrun.binding,
    tools: [...hrun.binding.tools, { capability: 'session.office' }]
  };
  await pool.query('UPDATE agent_runs SET binding=$2 WHERE id=$1', [hrun.id, mutated]);
  assert.equal(
    (await revalidateSessionRun(pool, hrun.id)).reason,
    'h2h_task_requires_intent_suggestion'
  );
  await pool.query('UPDATE agent_runs SET binding=$2 WHERE id=$1', [hrun.id, hrun.binding]);
  report.passed = true;
  if (browser) {
    const archived = (await request('GET', '/api/v1/projects/' + project.id)).project;
    await request('POST', '/api/v1/projects/' + project.id + '/update', {
      expectedRevision: archived.revision,
      name: archived.name,
      description: archived.description,
      lifecycle: 'active'
    });
    await suggest(
      '交心：建议打开新的交流对话',
      { kind: 'new_session', summary: '整理摄影练习目标' },
      { sessionId: companion.sessionId }
    );
    await suggest(
      '桌面对话：创建阅读计划项目',
      { kind: 'new_project', projectName: '阅读计划', description: '每月阅读并记录' },
      { sessionId: desktop.sessionId }
    );
    await suggest(
      '项目对话：在学习计划内继续',
      { kind: 'new_session', summary: '讨论下一周练习' },
      { sessionId: inProject.sessionId }
    );
    await app.listen({ host: '127.0.0.1', port: 0 });
    // Same isolated cookie can be installed via login in the browser.
    console.log(
      JSON.stringify({
        url: 'http://127.0.0.1:' + app.server.address().port + '/session/' + companion.sessionId,
        email: 'intent-owner@example.test',
        password: 'Intent-isolated-test-123',
        projectSession: inProject.sessionId,
        desktopSession: desktop.sessionId,
        schema,
        report
      })
    );
    await new Promise(() => {});
  } else {
    console.log(JSON.stringify(report));
    await cleanup();
  }
} catch (error) {
  report.error = error.stack;
  console.error(error);
  await cleanup();
  process.exitCode = 1;
}
