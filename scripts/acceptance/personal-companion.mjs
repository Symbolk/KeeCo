import { SecretsBox } from '@keeco/secrets';
import {
  PgModelCatalogStore,
  ProviderCredentialResolver,
  TenantScopeModelAccessPolicy,
  createNativeModelCall,
  resolveAuthorizedModel
} from '@keeco/model-gateway';
import { verifyRealCompanion } from './personal-companion-real.mjs';
import { PgIdentityStore } from '@keeco/identity';
// Isolated conversation + model/tool protocol acceptance. Never writes to the daily database.
import { createServer } from 'node:http';
import { Buffer } from 'node:buffer';
import { setTimeout } from 'node:timers';
import { randomBytes } from 'node:crypto';
import { mkdtempSync, rmSync, writeFileSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { resolve } from 'node:path';
import { configSchema, loadConfig } from '@keeco/config';
import { createPool, migrate } from '@keeco/storage';
import { newEntityId } from '@keeco/ids';
import { PgPersonalCompanion } from '@keeco/session';
import { buildApp } from '../../apps/api/dist/app.js';
const realIndex = process.argv.indexOf('--real-model');
const realModel = realIndex < 0 ? undefined : process.argv[realIndex + 1];
if (realIndex >= 0 && (!realModel || realModel.startsWith('--')))
  throw Error('--real-model requires an exact configured shared model ID');
if (
  realModel &&
  process.argv.some((arg) =>
    [
      '--browser',
      '--discovery-browser',
      '--personalized-browser',
      '--greeting',
      '--memory-following',
      '--ordinary-memory'
    ].includes(arg)
  )
)
  throw Error('Real companion acceptance runs separately and always cleans up');
// UI-only replay of a captured real-model question; never used by --real-model.
const discoveryBrowser = process.argv.includes('--discovery-browser');
const discoveryCapture = discoveryBrowser
  ? JSON.parse(readFileSync('.local/personal-companion-discovery-real.json', 'utf8')).rounds[0]
  : null;
let discoveryPublished = false;
let sourcePool, liveCall;
const sourcePrincipal = { tenantId: 'local', userId: newEntityId() };
const proxyToken = randomBytes(32).toString('hex');
const realRequests = [];
let realFailure;
const personalizedBrowser = process.argv.includes('--personalized-browser');
const browser = process.argv.includes('--browser') || personalizedBrowser || discoveryBrowser;
const following = process.argv.includes('--memory-following');
const questionChain = process.argv.includes('--question-chain');
const greeting = process.argv.includes('--greeting') || discoveryBrowser || questionChain;
let greetingCheck;
const ordinaryMemory = process.argv.includes('--ordinary-memory');
let followingCheck;
const schema = 'companion_browser_' + randomBytes(8).toString('hex');
const directory = mkdtempSync(resolve(tmpdir(), 'keeco-companion-browser-'));
let app,
  monitor,
  pool,
  closing,
  calls = 0,
  targetBody = '回答先给简短结论',
  sawCompanion = false,
  readRequested = false;
const model = createServer((request, response) => {
  void (async () => {
    if (
      request.headers.authorization !== 'Bearer ' + proxyToken ||
      request.url !== '/v1/chat/completions'
    ) {
      response.writeHead(403);
      response.end();
      return;
    }
    const chunks = [];
    for await (const chunk of request) chunks.push(chunk);
    const body = JSON.parse(Buffer.concat(chunks).toString());
    if (
      ++calls > (realModel ? (process.argv.includes('--work') ? 60 : 36) : ordinaryMemory ? 30 : 16)
    )
      throw Error('Isolated model budget exceeded');
    if (liveCall) {
      if (Buffer.concat(chunks).byteLength > 512_000)
        throw Error('Real model input budget exceeded');
      const references = body.messages.flatMap((message) => {
        const contents =
          typeof message.content === 'string'
            ? [message.content]
            : (message.content ?? [])
                .filter((part) => part.type === 'text')
                .map((part) => part.text);
        return contents.flatMap((text) =>
          text.split('\n\n').flatMap((part) => {
            try {
              const value = JSON.parse(part);
              return value.kind === 'reference' && value.source === 'keeco.core-memory'
                ? [JSON.parse(value.content)]
                : [];
            } catch {
              return [];
            }
          })
        );
      });
      realRequests.push({
        number: calls,
        memory: references.flatMap((ref) =>
          ref.materials.map((item) => ({ scope: item.source.resourceType, text: item.text }))
        )
      });
      const cancellation = new globalThis.AbortController();
      response.once('close', () => {
        if (!response.writableFinished) cancellation.abort();
      });
      const result = await liveCall({
        ...sourcePrincipal,
        modelIdentifier: realModel,
        request: {
          protocol: 'openai.chat',
          operation: 'inference',
          body: {
            ...body,
            model: realModel,
            max_tokens: process.argv.includes('--work') ? 8192 : 2048
          },
          signal: globalThis.AbortSignal.any([
            cancellation.signal,
            globalThis.AbortSignal.timeout(process.argv.includes('--work') ? 240_000 : 90_000)
          ])
        }
      });
      response.writeHead(result.status, {
        'content-type': result.headers['content-type'] ?? 'application/json'
      });
      for await (const chunk of result.body) response.write(chunk);
      response.end();
      return;
    }
    const tools = body.tools?.map((entry) => entry.function) ?? [];
    let tool, args;
    const text = discoveryCapture
      ? discoveryCapture.output
      : greeting
        ? '最近的配合有什么想调整的吗？'
        : targetBody
          ? `我已记住：${targetBody}。`
          : '已忘记这个偏好，我们可以继续聊。';
    if (greeting) {
      await greetingCheck?.(body);
      tool = tools.find((entry) => entry.description?.startsWith('Finalize this request'));
      if (tool) args = { status: 'completed', summary: text };
      if (
        (discoveryBrowser || questionChain) &&
        !discoveryPublished &&
        tools.some((entry) => entry.description?.startsWith('Offer one purposeful'))
      ) {
        tool = tools.find((entry) => entry.description?.startsWith('Offer one purposeful'));
        const captured = discoveryCapture?.tools.find(
          (entry) => entry.capability_id === 'session.prompt'
        ).input ?? {
          question: '最近有什么想推进的事？',
          choices: ['推进一个项目', '学习新东西', '先随便聊聊']
        };
        args = { question: captured.question, choices: captured.choices };
        discoveryPublished = true;
      }
    } else if (followingCheck && tools.length) {
      ({ tool, args } = await followingCheck(body, tools));
    } else if (tools.length) {
      if (!JSON.stringify(body.messages).includes('keeco.personal-companion.v1'))
        throw Error('Companion context missing from actual model request');
      sawCompanion = true;
      const recorded = (
        await pool.query(
          "SELECT id,body,revision FROM memory_records WHERE scope_kind='personal' AND NOT deleted"
        )
      ).rows[0];
      if (!readRequested) {
        tool = tools.find((entry) =>
          entry.description?.startsWith('Read authorized current memory')
        );
        args = {};
        readRequested = true;
      } else if (targetBody === null && recorded) {
        tool = tools.find((entry) =>
          entry.description?.startsWith('Update the existing Markdown memory')
        );
        args = { intent: 'explicit', scope: 'personal', forget: true };
      } else if (targetBody !== null && (!recorded || recorded.body !== targetBody)) {
        if (recorded && !JSON.stringify(body.messages).includes(recorded.id))
          throw Error('Existing memory missing from model context');
        tool = tools.find((entry) =>
          entry.description?.startsWith('Update the existing Markdown memory')
        );
        args = {
          intent: 'preference',
          scope: 'personal',
          text: targetBody,
          forget: false
        };
      } else {
        tool = tools.find((entry) => entry.description?.startsWith('Finalize this request'));
        args = { status: 'completed', summary: text };
      }
      if (!tool) throw Error('Required memory/result tool unavailable');
    }
    const message = tool
      ? {
          role: 'assistant',
          tool_calls: [
            {
              index: 0,
              id: 'companion-call-' + calls,
              type: 'function',
              function: { name: tool.name, arguments: JSON.stringify(args) }
            }
          ]
        }
      : { role: 'assistant', content: tools.length || greeting ? text : '交心' };
    const reason = tool ? 'tool_calls' : 'stop';
    const usage = { prompt_tokens: 100, completion_tokens: 30, total_tokens: 130 };
    response.writeHead(200, {
      'content-type': body.stream ? 'text/event-stream' : 'application/json'
    });
    if (body.stream) {
      for (const [delta, finish, metering] of [
        [message, null, undefined],
        [{}, reason, usage]
      ])
        response.write(
          'data: ' +
            JSON.stringify({
              id: 'companion-protocol-response',
              model: 'companion-test',
              object: 'chat.completion.chunk',
              choices: [{ index: 0, delta, finish_reason: finish }],
              ...(metering ? { usage: metering } : {})
            }) +
            '\n\n'
        );
      response.end('data: [DONE]\n\n');
    } else
      response.end(
        JSON.stringify({
          id: 'companion-protocol-response',
          model: 'companion-test',
          choices: [{ index: 0, message, finish_reason: reason }],
          usage
        })
      );
  })().catch((error) => {
    if (greeting || realModel) console.error(error.message);
    if (realModel && !response.destroyed) realFailure = error.message;
    if (response.headersSent) response.destroy(error);
    else {
      response.writeHead(500, { 'content-type': 'application/json' });
      response.end(JSON.stringify({ error: { message: error.message } }));
    }
  });
});
async function close() {
  if (closing) return closing;
  closing = (async () => {
    try {
      await app?.close();
    } finally {
      try {
        if (pool) await pool.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
      } finally {
        await pool?.end();
        if (sourcePool) {
          await sourcePool.query('ROLLBACK');
          await sourcePool.end();
        }
        model.closeAllConnections();
        if (model.listening) await new Promise((done) => model.close(done));
        rmSync(directory, { recursive: true, force: true });
        console.log(JSON.stringify({ cleaned: true, schema, modelRequests: calls }));
      }
    }
  })();
  return closing;
}
for (const signal of ['SIGINT', 'SIGTERM'])
  process.once(signal, () => void close().then(() => process.exit(0)));
process.once('uncaughtException', (error) => {
  console.error(error);
  void close().then(() => process.exit(1));
});
try {
  if (realModel) {
    const source = await loadConfig('config/local.yaml');
    if (!source.database || !source.secrets) throw Error('Configured model catalog required');
    sourcePool = createPool({ ...source.database, maxConnections: 1 }, () => {});
    await sourcePool.query('BEGIN READ ONLY');
    const store = new PgModelCatalogStore(sourcePool);
    const policy = new TenantScopeModelAccessPolicy(store);
    const binding = await resolveAuthorizedModel(
      store,
      policy,
      sourcePrincipal,
      realModel,
      'openai.chat'
    );
    if (
      binding.model.ownerUserId !== null ||
      binding.provider.ownerUserId !== null ||
      binding.provider.spendLimitMicros !== null
    )
      throw Error('Only authorized uncapped shared models are supported');
    liveCall = createNativeModelCall({
      store,
      policy,
      credentials: new ProviderCredentialResolver(new SecretsBox(source.secrets))
    });
  }
  const loaded = await loadConfig('.local/test-database.yaml');
  if (!loaded.database) throw Error('Dedicated TEST database required');
  const database = { ...loaded.database, schema };
  pool = createPool(database, () => {});
  await migrate(pool, resolve('migrations'), schema);
  await new Promise((done) => model.listen(0, '127.0.0.1', done));
  const built = await buildApp(
    configSchema.parse({
      database,
      artifacts: { directory },
      identity: { cookieName: 'keeco_' + schema },
      dev: { ui: { upstream: 'http://127.0.0.1:5173' } },
      secrets: { masterKey: randomBytes(32).toString('base64') },
      logging: { level: 'silent' }
    })
  );
  app = built.app;
  monitor = built.monitor;
  const email = 'companion-browser@example.test',
    password = 'Companion-browser-isolated-123';
  const registered = await app.inject({
    method: 'POST',
    url: '/api/v1/auth/register',
    payload: { email, password }
  });
  if (registered.statusCode !== 201) throw Error('Registration failed');
  const raw = registered.headers['set-cookie'];
  const cookie = (Array.isArray(raw) ? raw[0] : raw).split(';')[0];
  async function request(method, url, payload) {
    const response = await app.inject({
      method,
      url,
      headers: { cookie },
      ...(payload === undefined ? {} : { payload })
    });
    if (response.statusCode >= 300) throw Error(url + ': ' + response.body);
    return response.json();
  }
  const provider = (
    await request('POST', '/api/v1/model-providers?scope=own', {
      providerKey: 'companion-test',
      name: '隔离交心测试',
      baseUrl: `http://127.0.0.1:${model.address().port}/v1`,
      apiKey: proxyToken
    })
  ).data;
  const catalog = (
    await request('POST', '/api/v1/models?scope=own', {
      providerId: provider.id,
      modelId: 'companion-test',
      upstreamModelId: 'companion-test',
      name: { zh: '隔离交心模型' },
      protocol: 'openai.chat'
    })
  ).data;
  if (personalizedBrowser) {
    const { companion } = await request('POST', '/api/v1/personal-companion', {});
    const user = (
      await pool.query('SELECT id,tenant_id FROM identity_users WHERE email=$1', [email])
    ).rows[0];
    const previous = new Date(Date.now() - 3 * 86_400_000);
    await new PgPersonalCompanion(pool, 'default').visit(
      { tenantId: user.tenant_id, userId: user.id },
      'Asia/Shanghai',
      previous
    );
    const text = '我想调整一起工作的节奏，先把产品首版做好。';
    await pool.query(
      `INSERT INTO session_inputs(id,session_id,tenant_id,input_seq,actor_type,actor_id,kind,content,status,created_at)
      VALUES($1,$2,$3,1,'human',$4,'advance',$5,'processed',$6)`,
      [newEntityId(), companion.sessionId, user.tenant_id, user.id, { text }, previous]
    );
    const itemId = newEntityId();
    await pool.query(
      `INSERT INTO session_items(id,session_id,tenant_id,kind,audience,through_seq,payload)
      VALUES($1,$2,$3,'user_message','members',1,$4)`,
      [itemId, companion.sessionId, user.tenant_id, { text }]
    );
    await request('POST', '/api/v1/highlights', {
      scope: { kind: 'session', sessionId: companion.sessionId },
      type: 'decision',
      title: '产品首版的推进节奏',
      source: { kind: 'session_item', sessionId: companion.sessionId, itemId }
    });
  }
  await app.listen({ host: '127.0.0.1', port: browser ? 4324 : 0 });
  if (browser)
    console.log(
      JSON.stringify({
        url: 'http://127.0.0.1:4324/session/heart-to-heart',
        email,
        password,
        schema
      })
    );
  else if (realModel) {
    await verifyRealCompanion({
      request,
      pool,
      modelId: catalog.id,
      realModel,
      realRequests,
      failure: () => realFailure,
      continuation: process.argv.includes('--continuation'),
      discovery: process.argv.includes('--discovery'),
      work: process.argv.includes('--work'),
      resumeWork: process.argv.includes('--resume-work')
    });
    await close();
  } else if (questionChain) {
    await verifyQuestionChain(request);
    await close();
  } else if (greeting) {
    await verifyGreeting(request);
    await close();
  } else if (ordinaryMemory) {
    await verifyOrdinaryWrites(request, catalog.id);
    await close();
  } else if (following) {
    await verifyFollowing(request, catalog.id);
    await close();
  } else {
    const { companion } = await request('POST', '/api/v1/personal-companion', {});
    let round = 0;
    let rememberedId;
    for (const preference of ['回答先给简短结论', '回答先给结论，再解释原因', null, null]) {
      round++;
      readRequested = false;
      targetBody = preference;
      const draft = await request('POST', '/api/v1/session-drafts', {});
      await request('POST', '/api/v1/session-inputs', {
        sessionId: companion.sessionId,
        submissionToken: draft.submissionToken,
        kind: 'advance',
        text: targetBody
          ? '请记住我的偏好：' + targetBody
          : round === 3
            ? '忘记我的回答风格偏好。'
            : '我们继续聊。',
        modelId: catalog.id
      });
      let completed = false;
      for (let attempt = 0; attempt < 100; attempt++) {
        await new Promise((done) => setTimeout(done, 300));
        // Simulate the owner's approval for this exact synthetic memory write only.
        // Keep the product's normal tool approval policy in force.
        const pending = (
          await pool.query(
            `SELECT c.id,c.run_id,c.capability_id,c.approval FROM agent_calls c
        JOIN agent_runs r ON r.id=c.run_id WHERE r.session_id=$1 AND c.approval->>'status'='pending'`,
            [companion.sessionId]
          )
        ).rows;
        for (const call of pending) {
          if (call.capability_id !== 'memory.write')
            throw Error('Unexpected approval: ' + call.capability_id);
          await request('POST', `/api/v1/runs/${call.run_id}/approvals/${call.id}`, {
            requestDigest: call.approval.requestDigest,
            decision: 'approved'
          });
        }
        const runs = (
          await pool.query('SELECT status,failure FROM agent_runs WHERE session_id=$1', [
            companion.sessionId
          ])
        ).rows;
        if (runs.some((run) => ['failed', 'canceled'].includes(run.status)))
          throw Error(
            'Run failed: ' +
              JSON.stringify({
                runs,
                monitor: monitor.snapshot().events.filter((event) => event.level === 'error')
              })
          );
        if (runs.length === round && runs.every((run) => run.status === 'succeeded')) {
          completed = true;
          break;
        }
      }
      const records = (
        await pool.query(
          "SELECT id,body FROM memory_records WHERE scope_kind='personal' AND NOT deleted"
        )
      ).rows;
      if (
        !completed ||
        !sawCompanion ||
        (targetBody === null
          ? records.length !== 0
          : records.length !== 1 ||
            records[0].body !== targetBody ||
            (rememberedId && rememberedId !== records[0].id))
      ) {
        const diagnostics = (
          await pool.query('SELECT capability_id,status,result FROM agent_calls')
        ).rows;
        throw Error(
          'Companion execution did not settle with a real memory receipt: ' +
            JSON.stringify({ completed, sawCompanion, records, diagnostics })
        );
      }
      if (records[0]) rememberedId = records[0].id;
      const active = (
        await pool.query(
          `SELECT input FROM agent_calls WHERE kind='model' ORDER BY created_at DESC LIMIT 1`
        )
      ).rows[0]?.input;
      const memory = active?.context?.pack?.references?.references?.find(
        (ref) => ref.id === 'keeco.core-memory'
      );
      if (targetBody === null && memory?.content)
        throw Error('Forgotten memory still injected as current memory');
    }
    const report = {
      passed: true,
      deterministicProtocol: true,
      modelRequests: calls,
      memoryRecordsAfterForget: 0,
      rounds: 4,
      correctedSameRecord: true
    };
    writeFileSync(
      '.local/personal-companion-acceptance.json',
      JSON.stringify(report, null, 2) + '\n'
    );
    console.log(JSON.stringify(report));
    await close();
  }
} catch (error) {
  console.error(error);
  await close();
  process.exitCode = 1;
}

// Inspect the actual provider request, not memory.read output or a page snapshot.
async function verifyFollowing(request, modelId) {
  const { companion } = await request('POST', '/api/v1/personal-companion', {});
  const draft = await request('POST', '/api/v1/session-drafts', {});
  const normal = await request('POST', '/api/v1/personal-companion/handoffs', {
    submissionToken: draft.submissionToken,
    text: '验证同一套记忆'
  });
  const user = (
    await pool.query("SELECT id FROM identity_users WHERE email='companion-browser@example.test'")
  ).rows[0];
  const platformUserId = newEntityId();
  await new PgIdentityStore(pool).createUser({
    id: platformUserId,
    tenantId: '',
    email: 'platform-memory-follow@example.test',
    displayName: 'Platform',
    roles: ['system_admin'],
    passwordHash: 'unusable:test-platform'
  });
  await pool.query(
    `UPDATE identity_account_memberships SET account_id=(SELECT account_id FROM identity_account_memberships WHERE user_id=$2) WHERE user_id=$1`,
    [platformUserId, user.id]
  );
  const scopes = (await request('GET', '/api/v1/memory/scopes')).scopes;
  const personal = scopes.find((scope) => scope.kind === 'personal');
  const global = scopes.find((scope) => scope.kind === 'global');
  let command = 0;
  const save = (scope, text, enabled = true) =>
    request('POST', '/api/v1/memory/document', {
      scope: { kind: scope.kind, id: scope.id },
      commandId: 'follow-' + ++command,
      memory: { text },
      enabled
    });
  const observed = [];
  let expected = {},
    expectCompanion = false,
    step = 0,
    update;
  function references(body) {
    return body.messages.flatMap((message) => {
      const parts =
        typeof message.content === 'string'
          ? [message.content]
          : (message.content ?? []).filter((part) => part.type === 'text').map((part) => part.text);
      return parts.flatMap((text) =>
        text.split('\n\n').flatMap((part) => {
          try {
            const value = JSON.parse(part);
            return value.kind === 'reference' ? [value] : [];
          } catch {
            return [];
          }
        })
      );
    });
  }
  followingCheck = async (body, tools) => {
    const refs = references(body);
    if (refs.some((ref) => ref.source === 'keeco.personal-companion') !== expectCompanion)
      throw Error('Unexpected companion context on actual model request');
    const memory = refs.filter((ref) => ref.source === 'keeco.core-memory');
    if (memory.length !== (Object.keys(expected).length ? 1 : 0))
      throw Error(
        'Expected one current memory projection: ' + JSON.stringify(refs.map((ref) => ref.source))
      );
    const actual = memory.length
      ? Object.fromEntries(
          JSON.parse(memory[0].content).materials.map((item) => [
            item.source.resourceType,
            item.text
          ])
        )
      : {};
    if (
      JSON.stringify(Object.entries(actual).sort()) !==
      JSON.stringify(Object.entries(expected).sort())
    )
      throw Error(
        'Model received stale or missing memory: ' + JSON.stringify({ expected, actual })
      );
    observed.push({ companion: expectCompanion, step, memory: actual });
    if (step++ === 0) {
      // A page save while a turn is running must be reflected in its next tool/model round.
      await update();
      return {
        tool: tools.find((entry) =>
          entry.description?.startsWith('Read authorized current memory')
        ),
        args: {}
      };
    }
    return {
      tool: tools.find((entry) => entry.description?.startsWith('Finalize this request')),
      args: { status: 'completed', summary: '验证完成' }
    };
  };
  async function run(sessionId, companionMode, before, after) {
    expectCompanion = companionMode;
    step = 0;
    await before();
    update = after;
    const beforeCount = Number(
      (await pool.query('SELECT count(*) FROM agent_runs WHERE session_id=$1', [sessionId])).rows[0]
        .count
    );
    const token = await request('POST', '/api/v1/session-drafts', {});
    await request('POST', '/api/v1/session-inputs', {
      sessionId,
      submissionToken: token.submissionToken,
      kind: 'advance',
      text: '继续验证',
      modelId
    });
    for (let attempt = 0; attempt < 100; attempt++) {
      await new Promise((done) => setTimeout(done, 300));
      const runs = (
        await pool.query(
          'SELECT status,failure FROM agent_runs WHERE session_id=$1 ORDER BY created_at',
          [sessionId]
        )
      ).rows;
      if (runs.some((run) => ['failed', 'canceled'].includes(run.status)))
        throw Error(JSON.stringify(runs));
      if (runs.length === beforeCount + 1 && runs.every((run) => run.status === 'succeeded')) {
        if (step !== 2) throw Error('Expected two verified model rounds');
        return;
      }
    }
    throw Error('Memory following run timed out');
  }
  const content = (tag) => async () => {
    expected = { global: 'global-' + tag, personal: 'personal-' + tag };
    await save(global, expected.global);
    await save(personal, expected.personal);
  };
  await run(companion.sessionId, true, content('a'), content('b'));
  await run(normal.sessionId, false, content('c'), content('d'));
  await run(
    normal.sessionId,
    false,
    async () => {
      expected = {};
      await save(global, 'disabled-global', false);
      await save(personal, 'disabled-personal', false);
    },
    content('enabled')
  );
  await run(
    companion.sessionId,
    true,
    async () => {
      expected = {};
      await save(global, '');
      await save(personal, '');
    },
    content('restored')
  );
  const report = {
    passed: true,
    deterministicProtocol: true,
    modelRequests: calls,
    verifiedModelRounds: observed.length,
    sessions: 2,
    observed
  };
  writeFileSync('.local/memory-following-acceptance.json', JSON.stringify(report, null, 2) + '\n');
  console.log(JSON.stringify(report));
}

async function verifyOrdinaryWrites(request, modelId) {
  const create = async (projectId) => {
    const draft = await request('POST', '/api/v1/session-drafts', {});
    return (
      await request('POST', '/api/v1/session-inputs', {
        submissionToken: draft.submissionToken,
        kind: 'context',
        text: '隔离记忆验收',
        ...(projectId ? { projectId } : {})
      })
    ).sessionId;
  };
  const ordinary = await create();
  const second = await create();
  const project = (
    await request('POST', '/api/v1/projects', {
      name: '隔离记忆项目',
      description: '',
      commandKey: 'ordinary-memory-project'
    })
  ).project;
  const projectSession = await create(project.id);
  const { companion } = await request('POST', '/api/v1/personal-companion', {});
  let expected = {},
    active,
    step = 0,
    verified = 0,
    approvals = 0;
  const observed = [];
  const references = (body) =>
    body.messages.flatMap((message) => {
      const text =
        typeof message.content === 'string'
          ? message.content
          : (message.content ?? [])
              .filter((part) => part.type === 'text')
              .map((part) => part.text)
              .join('\n\n');
      return text.split('\n\n').flatMap((part) => {
        try {
          const value = JSON.parse(part);
          return value.kind === 'reference' ? [value] : [];
        } catch {
          return [];
        }
      });
    });
  followingCheck = async (body, tools) => {
    const refs = references(body);
    const policy = refs.find((ref) => ref.source === 'keeco.memory-write-policy');
    if (!policy) throw Error('Ordinary conversation lacks memory write instructions');
    const writeTool = tools.find((entry) =>
      entry.description?.startsWith('Update the existing Markdown memory')
    );
    if (!writeTool?.description.includes('判断是否需要沉淀'))
      throw Error('Ordinary automatic-write guidance missing from tool metadata');
    const scopes = JSON.parse(policy.content).scopes;
    if (!scopes.some((scope) => scope.kind === 'personal' && scope.enabled))
      throw Error('Automatic ordinary personal memory unavailable');
    if (
      refs.some((ref) => ref.source === 'keeco.personal-companion') !==
      (active.sessionId === companion.sessionId)
    )
      throw Error('Ordinary conversation incorrectly depends on companion context');
    const content = refs.find((ref) => ref.source === 'keeco.core-memory')?.content;
    const actual = content
      ? Object.fromEntries(
          JSON.parse(content).materials.map((item) => [item.source.resourceType, item.text])
        )
      : {};
    const visible = Object.fromEntries(
      Object.entries(expected).filter(
        ([kind]) => kind !== 'project' || active.sessionId === projectSession
      )
    );
    if (JSON.stringify(actual) !== JSON.stringify(visible))
      throw Error(
        'Latest Markdown missing from actual model request: ' + JSON.stringify({ actual, visible })
      );
    verified++;
    observed.push({ scenario: active.name, step, scopes: Object.keys(actual) });
    if (step++ === 0 && active.write) {
      const tool = tools.find((entry) =>
        entry.description?.startsWith('Update the existing Markdown memory')
      );
      if (!tool) throw Error('Memory write tool not offered');
      if (active.write.forget) delete expected[active.write.scope];
      else expected[active.write.scope] = active.write.text;
      return { tool, args: active.write };
    }
    return {
      tool: tools.find((entry) => entry.description?.startsWith('Finalize this request')),
      args: { status: 'completed', summary: '记忆验证完成' }
    };
  };
  const first = '回答先给结论。\n示例优先使用 TypeScript。';
  const corrected = '回答先给结论，再解释原因。\n示例优先使用 TypeScript。';
  const cases = [
    {
      name: 'first',
      sessionId: ordinary,
      text: '以后回答先给结论，示例我一直习惯用 TypeScript。',
      write: { intent: 'preference', scope: 'personal', text: first }
    },
    {
      name: 'correction',
      sessionId: second,
      text: '以后先给结论，再解释原因，其他习惯保持。',
      write: { intent: 'preference', scope: 'personal', text: corrected }
    },
    { name: 'temporary', sessionId: second, text: '这一次只给结果，不要记住这次要求。' },
    { name: 'companion-read', sessionId: companion.sessionId, text: '继续沿用我的习惯。' },
    {
      name: 'project',
      sessionId: projectSession,
      text: '请记住这个项目约定：接口统一返回 JSON。',
      write: {
        intent: 'explicit',
        scope: 'project',
        scopeId: project.id,
        text: '接口统一返回 JSON。'
      }
    },
    {
      name: 'partial-forget',
      sessionId: ordinary,
      text: '忘记我的回答风格要求，保留示例习惯。',
      write: { intent: 'explicit', scope: 'personal', text: '示例优先使用 TypeScript。' }
    },
    {
      name: 'forget',
      sessionId: ordinary,
      text: '清空整份个人记忆。',
      write: { intent: 'explicit', scope: 'personal', forget: true }
    },
    { name: 'continue', sessionId: second, text: '我们继续。' }
  ];
  for (active of cases) {
    step = 0;
    const before = Number(
      (await pool.query('SELECT count(*) FROM agent_runs WHERE session_id=$1', [active.sessionId]))
        .rows[0].count
    );
    const commandCount = Number(
      (await pool.query('SELECT count(*) FROM memory_commands')).rows[0].count
    );
    const draft = await request('POST', '/api/v1/session-drafts', {});
    await request('POST', '/api/v1/session-inputs', {
      sessionId: active.sessionId,
      submissionToken: draft.submissionToken,
      kind: 'advance',
      text: active.text,
      modelId
    });
    let done = false;
    for (let attempt = 0; attempt < 120; attempt++) {
      await new Promise((resolve) => setTimeout(resolve, 250));
      const pending = (
        await pool.query(
          `SELECT c.id,c.run_id,c.capability_id,c.approval FROM agent_calls c
        JOIN agent_runs r ON r.id=c.run_id WHERE r.session_id=$1 AND c.approval->>'status'='pending'`,
          [active.sessionId]
        )
      ).rows;
      for (const call of pending) {
        if (call.capability_id !== 'memory.write') throw Error('Unexpected approval');
        await request('POST', `/api/v1/runs/${call.run_id}/approvals/${call.id}`, {
          requestDigest: call.approval.requestDigest,
          decision: 'approved'
        });
        approvals++;
      }
      const runs = (
        await pool.query('SELECT status,failure FROM agent_runs WHERE session_id=$1', [
          active.sessionId
        ])
      ).rows;
      if (runs.some((run) => ['failed', 'canceled'].includes(run.status)))
        throw Error(JSON.stringify(runs));
      if (runs.length === before + 1 && runs.every((run) => run.status === 'succeeded')) {
        done = true;
        break;
      }
    }
    if (!done || step !== (active.write ? 2 : 1))
      throw Error('Ordinary memory run did not settle: ' + active.name);
    const after = Number((await pool.query('SELECT count(*) FROM memory_commands')).rows[0].count);
    if (after !== commandCount + (active.write ? 1 : 0)) throw Error('Unexpected memory writes');
    const scopes = (await request('GET', '/api/v1/memory/scopes')).scopes;
    for (const scope of scopes.filter((scope) => ['personal', 'project'].includes(scope.kind))) {
      const document = await request(
        'GET',
        `/api/v1/memory/document?kind=${scope.kind}&id=${scope.id}`
      );
      if (document.memory.text !== (expected[scope.kind] ?? ''))
        throw Error('Editor and conversation memory differ');
    }
  }
  const report = {
    passed: true,
    deterministicProtocol: true,
    scenarios: cases.length,
    verifiedModelRounds: verified,
    modelRequests: calls,
    approvals,
    observed
  };
  writeFileSync('.local/ordinary-memory-acceptance.json', JSON.stringify(report, null, 2) + '\n');
  console.log(JSON.stringify(report));
}

// Real Session/Agent execution against an isolated deterministic provider.
async function verifyGreeting(request) {
  const { companion } = await request('POST', '/api/v1/personal-companion', {});
  const scopes = (await request('GET', '/api/v1/memory/scopes')).scopes;
  const personal = scopes.find((scope) => scope.kind === 'personal');
  let expected = '# 我\n\n先说结论，简短交流。';
  async function save(commandId) {
    await request('POST', '/api/v1/memory/document', {
      scope: { kind: personal.kind, id: personal.id },
      commandId,
      memory: { text: expected },
      enabled: true
    });
  }
  await save('greeting-memory-first');
  let observed = 0;
  greetingCheck = async (body) => {
    const contents = JSON.stringify(body.messages);
    if (
      !contents.includes('系统主动问候触发') ||
      !contents.includes('keeco.personal-companion.v1') ||
      !contents.includes(expected.split('\n').at(-1))
    )
      throw Error(
        'Greeting context missing: ' +
          JSON.stringify({
            trigger: contents.includes('系统主动问候触发'),
            companion: contents.includes('keeco.personal-companion.v1'),
            memory: contents.includes(expected.split('\n').at(-1))
          })
      );
    if (
      body.tools?.some((tool) =>
        tool.function.description?.startsWith('Update the existing Markdown')
      )
    )
      throw Error('Greeting unexpectedly received memory mutation tools');
    observed++;
  };
  async function settle(inputId) {
    for (let i = 0; i < 120; i++) {
      const row = (
        await pool.query(
          'SELECT status,failure,input,binding FROM agent_runs WHERE idempotency_key=$1',
          ['session-input:' + inputId]
        )
      ).rows[0];
      if (row?.status === 'succeeded') {
        if (
          row.input.principal.subject.kind !== 'user' ||
          !row.input.principal.accountAuthentication
        )
          throw Error('Missing account identity on greeting');
        return;
      }
      if (row && ['failed', 'canceled'].includes(row.status))
        throw Error(JSON.stringify(row.failure));
      await new Promise((done) => setTimeout(done, 250));
    }
    throw Error(
      'Greeting did not settle: ' +
        JSON.stringify((await pool.query('SELECT status,failure FROM agent_runs')).rows)
    );
  }
  const visits = await Promise.all(
    [1, 2, 3].map(() =>
      request('POST', '/api/v1/personal-companion/visit', { timeZone: 'Asia/Shanghai' })
    )
  );
  if (new Set(visits.map((visit) => visit.inputId)).size !== 1)
    throw Error('Duplicate greeting inputs');
  await settle(visits[0].inputId);
  const first = (
    await pool.query('SELECT actor_type,authority_ceiling FROM session_inputs WHERE id=$1', [
      visits[0].inputId
    ])
  ).rows[0];
  if (first.actor_type !== 'service' || first.authority_ceiling.trigger !== 'companion-greeting')
    throw Error('Greeting impersonated user');
  const page = await request('GET', '/api/v1/sessions/' + companion.sessionId + '/items');
  const messages = page.items.filter((item) => item.kind === 'agent_message');
  if (!messages.some((item) => JSON.stringify(item.payload).includes('最近的配合')))
    throw Error('No normal assistant message');
  const repeated = await request('POST', '/api/v1/personal-companion/visit', {
    timeZone: 'Asia/Shanghai'
  });
  if (repeated.inputId !== visits[0].inputId || observed !== 1)
    throw Error('Repeat visit invoked model');
  expected = '# 我\n\n喜欢简短交流，可以聊聊最近的阅读。';
  await save('greeting-memory-latest');
  // Advance only the isolated fixture's last visit, then use the real endpoint again.
  await pool.query(
    "UPDATE session_events SET occurred_at=occurred_at-interval '1 day' WHERE session_id=$1 AND type='personal-companion.greeting-requested'",
    [companion.sessionId]
  );
  const next = await request('POST', '/api/v1/personal-companion/visit', {
    timeZone: 'Asia/Shanghai'
  });
  await settle(next.inputId);
  if (next.inputId === repeated.inputId || observed !== 2)
    throw Error('Next-day greeting did not run');
  if ((await pool.query('SELECT 1 FROM memory_commands')).rowCount !== 2)
    throw Error('Greeting unexpectedly wrote memory');
  const report = {
    passed: true,
    deterministicProtocol: true,
    verifiedModelRounds: observed,
    concurrentDeduplication: true,
    nextDayLatestMemory: true,
    normalAssistantMessages: true
  };
  writeFileSync(
    '.local/companion-greeting-acceptance.json',
    JSON.stringify(report, null, 2) + '\n'
  );
  console.log(JSON.stringify(report));
}

async function verifyQuestionChain(request) {
  const { companion } = await request('POST', '/api/v1/personal-companion', {});
  const visit = await request('POST', '/api/v1/personal-companion/visit', {
    timeZone: 'Asia/Shanghai'
  });
  async function settled(inputId) {
    for (let i = 0; i < 180; i++) {
      const run = (
        await pool.query('SELECT * FROM agent_runs WHERE idempotency_key=$1', [
          'session-input:' + inputId
        ])
      ).rows[0];
      if (run?.status === 'succeeded') return run;
      if (run && ['failed', 'canceled'].includes(run.status))
        throw Error(JSON.stringify(run.failure));
      await new Promise((done) => setTimeout(done, 200));
    }
    throw Error('Question chain did not settle');
  }
  const original = await settled(visit.inputId);
  const questions = (
    await pool.query('SELECT * FROM session_questions WHERE session_id=$1', [companion.sessionId])
  ).rows;
  if (
    questions.length !== 1 ||
    questions[0].response_mode !== 'respond' ||
    !/^[0-9a-f-]{14}7/.test(questions[0].question_id)
  )
    throw Error(
      'Greeting did not create one UUID v7 Session question: ' + JSON.stringify(questions)
    );
  const question = questions[0];
  const payload = { answers: [{ questionId: question.question_id, answer: '学习新东西' }] };
  const url = '/api/v1/genui/sessions/' + companion.sessionId + '/questions/answers';
  await request('POST', url, payload);
  await request('POST', url, payload);
  const saved = (
    await pool.query('SELECT * FROM session_questions WHERE question_id=$1', [question.question_id])
  ).rows[0];
  if (saved.status !== 'answered' || !saved.follow_up_input_id)
    throw Error('Answer was not continued');
  const next = await settled(saved.follow_up_input_id);
  if (
    next.id === original.id ||
    next.input.principal.subject.id !== original.input.principal.subject.id ||
    !next.binding.tools.some((tool) => tool.capability === 'memory.write') ||
    next.binding.tools.some((tool) =>
      ['session.question', 'automation.create', 'session.office'].includes(tool.capability)
    )
  )
    throw Error('Prompt response did not resolve the authorized H2H conversation binding');
  const inputs = (
    await pool.query('SELECT id FROM session_inputs WHERE session_id=$1', [companion.sessionId])
  ).rows;
  if (inputs.length !== 2) throw Error('Repeated answer duplicated input');
  if ((await pool.query('SELECT 1 FROM session_surfaces')).rowCount !== 0)
    throw Error('Prompt bypassed the question owner');
  const report = {
    passed: true,
    deterministicProtocol: true,
    sessionId: companion.sessionId,
    promptOwner: 'Session',
    questionId: question.question_id,
    answerReplayDeduplicated: true,
    sourceIdentityPreserved: true,
    greetingRestrictionReleased: true,
    h2hRestrictionPreserved: true
  };
  writeFileSync('.local/unified-question-chain-acceptance.json', JSON.stringify(report, null, 2));
  console.log(JSON.stringify(report));
}
