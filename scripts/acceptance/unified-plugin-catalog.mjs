import { execFileSync } from 'node:child_process';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import pg from 'pg';
import { createServer } from 'node:http';
import { setTimeout as delay } from 'node:timers/promises';
import { configSchema, loadConfig } from '@keeco/config';
import { createPool, migrate } from '@keeco/storage';
import { buildApp } from '../../apps/api/dist/app.js';

const loaded = await loadConfig('.local/test-database.yaml');
const url = new URL(loaded.database.connectionString);
assert.equal(url.hostname, '127.0.0.1');
assert.equal(url.port, '55432');
const suffix = randomBytes(6).toString('hex');
const name = `keeco_plugin_discovery_test_${suffix}`;
const schema = `discovery_${suffix}`;
const admin = new pg.Pool({ connectionString: url.toString() });
let pool,
  app,
  directory,
  provider,
  bootstrap,
  created = false;
const report = {
  scenario:
    'isolated Cordis composition: Office + foundation + configured monitor across session and Agent paths',
  databaseRemoved: false,
  attachmentsRemoved: false
};
const cancellation = new globalThis.AbortController();
const stop = () => cancellation.abort(new Error('Acceptance interrupted'));
process.once('SIGINT', stop);
process.once('SIGTERM', stop);
const failed = (error) => {
  report.error = error.message;
  process.exitCode = 1;
  stop();
};
process.once('uncaughtException', failed);
process.once('unhandledRejection', failed);
try {
  await admin.query(`CREATE DATABASE "${name}"`);
  created = true;
  url.pathname = `/${name}`;
  const database = {
    ...loaded.database,
    connectionString: url.toString(),
    schema,
    maxConnections: 8
  };
  pool = createPool(database, () => {});
  await migrate(pool, 'migrations', schema);
  directory = await mkdtemp(join(tmpdir(), 'keeco-plugin-discovery-'));
  ({ app } = await buildApp(
    configSchema.parse({
      database,
      ...(process.argv.includes('--browser')
        ? { dev: { ui: { upstream: 'http://127.0.0.1:5189' } } }
        : {}),
      artifacts: { directory },
      identity: { cookieName: `discovery_${suffix}` },
      secrets: { masterKey: randomBytes(32).toString('base64') },
      logging: { level: 'silent' }
    })
  ));
  const registration = await app.inject({
    method: 'POST',
    url: '/api/v1/auth/register',
    payload: {
      email: 'plugin-discovery@example.test',
      password: randomBytes(24).toString('base64url')
    }
  });
  assert.equal(registration.statusCode, 201, registration.body);
  const cookie = String(registration.headers['set-cookie']).split(';')[0];
  // Authorize the exact synthetic scenario through the same account API as the UI.
  const authorizations = await app.inject({
    url: '/api/v1/account/capability-authorizations',
    headers: { cookie }
  });
  assert.equal(authorizations.statusCode, 200, authorizations.body);
  for (const id of ['agent.capabilities', 'agent.finish', 'session.office']) {
    const capability = authorizations.json().capabilities.find((entry) => entry.id === id);
    assert.ok(capability?.registered, `${id} must be registered`);
    const allowed = await app.inject({
      method: 'POST',
      url: '/api/v1/account/capability-settings',
      headers: { cookie },
      payload: { capability: id, enabled: true, revision: capability.settingsRevision }
    });
    assert.equal(allowed.statusCode, 200, allowed.body);
  }
  const response = await app.inject({ url: '/api/v1/session-plugins', headers: { cookie } });
  assert.equal(response.statusCode, 200, response.body);
  const items = response.json().items;
  const office = items.find((p) => p.packageKey === 'office');
  assert.ok(office);
  report.catalog = {
    httpStatus: response.statusCode,
    count: items.length,
    selectable: items.filter((p) => p.selectable).length,
    visible: items.filter((p) => p.selectable && p.selection).length,
    office: {
      name: office.name,
      availability: office.availability,
      selectable: office.selectable,
      hasInstallationHandle: !!office.installationHandle,
      hasControlVersion: !!office.installationControlVersion,
      abilities: office.abilities.length,
      statusDetail: office.statusDetail
    }
  };
  assert.ok(report.catalog.visible >= 2, 'At least two application plugins need session adapters');
  assert.deepEqual(office.selection.cordis, { sourceNamespace: 'bundled', packageKey: 'office' });
  assert.equal(office.availability, 'ready');
  const market = await app.inject({
    url: '/api/v1/plugin-market/catalog?pageSize=100',
    headers: { cookie }
  });
  assert.equal(market.statusCode, 200, market.body);
  const shop = market.json().items;
  for (const row of shop) {
    const query = new globalThis.URLSearchParams({
      sourceNamespace: row.product.sourceNamespace,
      packageKey: row.product.packageKey
    });
    const detail = await app.inject({
      url: `/api/v1/plugin-market/catalog/entry?${query}`,
      headers: { cookie }
    });
    assert.equal(detail.statusCode, 200, `${row.product.packageKey}: ${detail.body}`);
  }
  report.catalog.detailsRead = shop.length;
  assert.deepEqual(
    shop
      .filter((row) => row.context.admission === 'session_available')
      .map((row) => row.product.packageKey)
      .sort(),
    items
      .filter((row) => row.selectable)
      .map((row) => row.packageKey)
      .sort()
  );
  report.catalog.storeParity = true;
  const detail = await app.inject({
    url: '/api/v1/plugin-market/catalog/entry?sourceNamespace=bundled&packageKey=office',
    headers: { cookie }
  });
  assert.equal(detail.statusCode, 200, detail.body);
  assert.equal(detail.json().document.context.admission, 'session_available');

  const monitor = items.find((item) => item.packageKey === 'monitor');
  const foundation = items.find((item) => item.packageKey === 'foundation');
  assert.ok(
    monitor?.selectable && foundation?.selectable,
    'Non-tool Cordis plugins are composable'
  );
  const composition = [
    { ...office.selection, operations: ['session.office#create'] },
    { ...foundation.selection },
    { ...monitor.selection, config: { capacity: 17 } }
  ];
  const check = async (plugins) =>
    app.inject({
      method: 'POST',
      url: '/api/v1/session-plugins/compose',
      headers: { cookie },
      payload: { plugins }
    });
  const preview = await check(composition);
  assert.equal(preview.statusCode, 200, preview.body);
  assert.equal(preview.json().entries.length, 3);
  assert.equal(
    preview.json().entries.find((entry) => entry.name === '@keeco/monitor').config.capacity,
    17
  );
  assert.equal(
    (await check([foundation.selection])).statusCode,
    422,
    'Missing dependency must refuse before submission'
  );
  assert.equal((await check([{ ...monitor.selection, config: { capacity: -1 } }])).statusCode, 422);
  report.composition = {
    entries: 3,
    nonToolPlugins: 2,
    localConfiguration: true,
    dependencyRefusal: true
  };

  let modelCalls = 0;
  let toolResult;
  provider = createServer(async (request, response) => {
    try {
      assert.ok(++modelCalls <= 24, 'scripted model request budget exceeded');
      let raw = '';
      for await (const chunk of request) raw += String(chunk);
      const body = JSON.parse(raw);
      // The same provider also receives background title/plain-text requests.
      if (!body.tools?.length) {
        response.writeHead(200, { 'content-type': 'application/json' });
        response.end(
          JSON.stringify({
            choices: [
              {
                index: 0,
                finish_reason: 'stop',
                message: {
                  role: 'assistant',
                  content: '隔离文档验收'
                }
              }
            ],
            usage: { prompt_tokens: 2, completion_tokens: 2, total_tokens: 4 }
          })
        );
        return;
      }
      const callNames = new Map(
        body.messages.flatMap((message) =>
          (message.tool_calls ?? []).map((call) => [call.id, call.function.name])
        )
      );
      const result = body.messages.findLast(
        (message) =>
          message.role === 'tool' &&
          ['session_office', 'session.office'].includes(callNames.get(message.tool_call_id))
      );
      const officeTool = body.tools?.find((tool) =>
        ['session_office', 'session.office'].includes(tool.function.name)
      );
      const finish = body.tools?.find((tool) =>
        ['agent_finish', 'agent.finish'].includes(tool.function.name)
      );
      if (!officeTool) {
        const discovery = body.tools?.find((tool) =>
          ['agent_capabilities', 'agent.capabilities'].includes(tool.function.name)
        );
        assert.ok(discovery, 'tool discovery must reach the model');
        response.writeHead(200, { 'content-type': 'application/json' });
        response.end(
          JSON.stringify({
            choices: [
              {
                index: 0,
                finish_reason: 'tool_calls',
                message: {
                  role: 'assistant',
                  tool_calls: [
                    {
                      id: `discover-${modelCalls}`,
                      type: 'function',
                      function: {
                        name: discovery.function.name,
                        arguments: JSON.stringify({ names: ['session.office', 'agent.finish'] })
                      }
                    }
                  ]
                }
              }
            ],
            usage: { prompt_tokens: 2, completion_tokens: 2, total_tokens: 4 }
          })
        );
        return;
      }
      if (result) toolResult = result.content;
      const message = result
        ? finish
          ? {
              role: 'assistant',
              content: null,
              tool_calls: [
                {
                  id: 'finish',
                  type: 'function',
                  function: {
                    name: finish.function.name,
                    arguments: JSON.stringify({
                      status: 'completed',
                      summary: 'Office created the isolated DOCX.'
                    })
                  }
                }
              ]
            }
          : { role: 'assistant', content: 'Office created the isolated DOCX.' }
        : {
            role: 'assistant',
            content: null,
            tool_calls: [
              {
                id: 'office-create',
                type: 'function',
                function: {
                  name: officeTool.function.name,
                  arguments: JSON.stringify({
                    operation: 'create',
                    arguments: {
                      format: 'docx',
                      title: '隔离目录验收',
                      plan: {
                        kind: 'docx',
                        title: '隔离目录验收',
                        blocks: [
                          {
                            type: 'paragraph',
                            text: '这是经会话插件选择和正式执行绑定创建的文档。'
                          }
                        ]
                      }
                    }
                  })
                }
              }
            ]
          };
      response.writeHead(200, { 'content-type': 'application/json' });
      response.end(
        JSON.stringify({
          choices: [
            { index: 0, message, finish_reason: 'tool_calls' in message ? 'tool_calls' : 'stop' }
          ],
          usage: { prompt_tokens: 2, completion_tokens: 2, total_tokens: 4 }
        })
      );
    } catch (error) {
      (report.modelErrors ??= []).push(error.message);
      response.writeHead(500, { 'content-type': 'application/json' });
      response.end(JSON.stringify({ error: { message: error.message } }));
    }
  });
  await new Promise((resolve) => provider.listen(0, '127.0.0.1', resolve));
  const me = (await app.inject({ url: '/api/v1/me', headers: { cookie } })).json();
  const headers = { cookie, 'x-keeco-context': me.id };
  const post = async (url, payload, status) => {
    cancellation.signal.throwIfAborted();
    const response = await app.inject({ method: 'POST', url, headers, payload });
    assert.equal(response.statusCode, status, response.body);
    return response.json();
  };
  const connection = await post(
    '/api/v1/model-providers?scope=own',
    {
      providerKey: 'office-catalog-fixture',
      name: 'Isolated Office fixture',
      baseUrl: `http://127.0.0.1:${provider.address().port}/v1`,
      apiKey: 'isolated-fixture'
    },
    201
  );
  const model = await post(
    '/api/v1/models?scope=own',
    {
      providerId: connection.data.id,
      modelId: 'office-catalog-fixture',
      upstreamModelId: 'fixture',
      name: { zh: 'Isolated Office fixture' }
    },
    201
  );
  await post(
    '/api/v1/models/preference/update',
    { modelScope: 'personal', defaultModelId: 'office-catalog-fixture' },
    200
  );
  const draft = await post('/api/v1/session-drafts', {}, 201);
  const accepted = await post(
    '/api/v1/session-inputs',
    {
      submissionToken: draft.submissionToken,
      kind: 'advance',
      text: '用 Office 创建 DOCX 文档',
      plugins: composition,
      executionOptions: { approvalMode: 'full_access' }
    },
    202
  );
  let run;
  for (let attempt = 0; attempt < 120; attempt++) {
    cancellation.signal.throwIfAborted();
    const result = await pool.query(
      `SELECT id,status,output,binding FROM agent_runs WHERE session_id=$1 ORDER BY created_at DESC LIMIT 1`,
      [accepted.sessionId]
    );
    run = result.rows[0];
    if (run && ['succeeded', 'failed', 'cancelled'].includes(run.status)) break;
    await delay(250);
  }
  if (run?.status !== 'succeeded') {
    report.pendingRun = {
      status: run?.status,
      calls: (
        await pool.query('SELECT capability_id,status,error FROM agent_calls WHERE run_id=$1', [
          run?.id
        ])
      ).rows,
      approvals: (await app.inject({ url: `/api/v1/runs/${run?.id}/approvals`, headers })).json(),
      toolResult,
      modelCalls
    };
  }
  assert.equal(run?.status, 'succeeded', JSON.stringify(report.pendingRun));
  const ceiling = (
    await pool.query('SELECT authority_ceiling FROM session_inputs WHERE id=$1', [accepted.inputId])
  ).rows[0].authority_ceiling;
  const tools = ceiling.executionBinding.tools.filter(
    (tool) => tool.capability === 'session.office'
  );
  assert.equal(tools.length, 1);
  assert.deepEqual(tools[0].operations, ['create']);
  assert.equal(tools[0].plugin, null);
  assert.deepEqual(tools[0].sessionPlugin.cordis, office.selection.cordis);
  assert.match(String(toolResult), /documentId/);
  const saved = await pool.query(
    "SELECT content FROM document_revisions WHERE owner_user_id=$1 AND format='docx'",
    [me.id]
  );
  assert.equal(saved.rowCount, 1, 'Exactly one DOCX revision must have been saved');
  assert.equal(
    saved.rows[0].content.subarray(0, 2).toString(),
    'PK',
    'Saved DOCX must be a ZIP package'
  );
  assert.equal(run.binding.pluginComposition.length, 3);
  report.officeRun = {
    status: run.status,
    modelCalls,
    capabilityVersion: tools[0].capabilityVersion,
    operations: tools[0].operations,
    hasDocumentReceipt: true,
    persistedDocx: true
  };
  const revision = await post(
    '/api/v1/models/' + model.data.id + '/publication-revisions',
    {},
    201
  );
  const specs = JSON.parse(
    execFileSync(
      process.execPath,
      [
        'node_modules/tsx/dist/cli.mjs',
        '--tsconfig',
        'src/client/tsconfig.json',
        'tests/fixtures/agent-definition/from-client.mjs',
        JSON.stringify({
          key: 'cordis-agent',
          name: 'Cordis session composition',
          goal: 'Create the requested document using selected session plugins.',
          modelId: 'office-catalog-fixture',
          modelCatalogId: model.data.id,
          modelRevisionDigest: revision.revisionDigest
        })
      ],
      { encoding: 'utf8' }
    )
  );
  const agent = await post(
    '/api/v1/agents',
    { name: 'Cordis session composition', spec: specs.runnableAgent },
    201
  );
  let expectedDocuments = 1;
  const graphRun = async (binding) => {
    const draft = await post('/api/v1/session-drafts', {}, 201);
    const submitted = await post(
      '/api/v1/session-inputs',
      {
        submissionToken: draft.submissionToken,
        kind: 'advance',
        text: 'Create DOCX with the selected plugin',
        plugins: composition,
        ...binding
      },
      202
    );
    for (let attempt = 0; attempt < 160; attempt++) {
      const result = await pool.query(
        'SELECT id,status,output,binding FROM agent_runs WHERE session_id=$1 ORDER BY created_at DESC LIMIT 1',
        [submitted.sessionId]
      );
      const run = result.rows[0];
      if (run) {
        const approvals =
          (await app.inject({ url: '/api/v1/runs/' + run.id + '/approvals', headers })).json()
            .approvals ?? [];
        for (const approval of approvals.filter((item) => item.actionable)) {
          assert.equal(approval.capabilityId, 'session.office');
          await post(
            '/api/v1/runs/' + run.id + '/approvals/' + approval.callId,
            { requestDigest: approval.requestDigest, decision: 'approved' },
            200
          );
        }
        if (['succeeded', 'failed', 'canceled'].includes(run.status)) {
          assert.equal(run.status, 'succeeded', JSON.stringify(run));
          assert.equal(run.binding.pluginComposition.length, 3);
          assert.equal(
            run.binding.pluginComposition.find(
              (row) => row.selection.cordis?.packageKey === monitor.packageKey
            ).entry.config.capacity,
            17
          );
          assert.ok(
            run.binding.tools.some((tool) => tool.sessionPlugin?.cordis?.packageKey === 'office')
          );
          const docs = await pool.query(
            "SELECT content FROM document_revisions WHERE owner_user_id=$1 AND format='docx'",
            [me.id]
          );
          assert.equal(
            docs.rowCount,
            ++expectedDocuments,
            'Each Agent must actually persist its DOCX'
          );
          assert.ok(docs.rows.every((row) => row.content.subarray(0, 2).toString() === 'PK'));
          assert.match(String(toolResult), /documentId/);
          return run;
        }
      }
      await delay(250);
    }
    throw Error('Agent session plugin run did not settle');
  };
  const debug = await post(
    '/api/v1/agents/session-debug-snapshots',
    { agentId: agent.id, spec: specs.runnableAgent },
    201
  );
  await graphRun({ agentDebug: debug });
  report.debugAgent = {
    status: 'succeeded',
    publicationPlugins: specs.runnableAgent.pluginBindings.length
  };
  const construction = await post(
    '/api/v1/agents/construction-runs?agentId=' + agent.id,
    {
      expectedDraftVersion: 1,
      idempotencyKey: 'cordis-composition-acceptance',
      source: { kind: 'native', version: 'native/v1', native: {} }
    },
    202
  );
  const candidateQuery = '?agentId=' + agent.id + '&candidateId=' + construction.candidateId;
  const validations = await post('/api/v1/agents/candidates/validations' + candidateQuery, {}, 200);
  assert.ok(
    validations.every((item) => item.result === 'passed'),
    JSON.stringify(validations)
  );
  const admission = await post(
    '/api/v1/agents/candidates/admission-decisions' + candidateQuery,
    {},
    201
  );
  const release = await post(
    '/api/v1/agents/releases?agentId=' + agent.id,
    { revisionId: admission.revision.id, channel: 'stable' },
    201
  );
  await post('/api/v1/agent-installations', { agentId: agent.id, releaseId: release.id }, 201);
  await post('/api/v1/agents/candidates/configuration-resolution' + candidateQuery, {}, 201);
  await graphRun({ agentId: agent.id, executionOptions: { approvalMode: 'full_access' } });
  assert.deepEqual(
    report.modelErrors ?? [],
    [],
    'Fixture model must not hide protocol errors behind retries'
  );
  report.publishedAgent = {
    status: 'succeeded',
    publicationPlugins: specs.runnableAgent.pluginBindings.length
  };
  report.verified = true;
  if (process.argv.includes('--browser')) {
    await app.listen({ host: '127.0.0.1', port: 4328 });
    bootstrap = createServer((_request, response) => {
      response.writeHead(302, {
        'set-cookie': registration.headers['set-cookie'],
        location: 'http://127.0.0.1:4328/'
      });
      response.end();
    });
    await new Promise((resolve) => bootstrap.listen(4329, '127.0.0.1', resolve));
    console.log(
      JSON.stringify({
        browser: 'http://127.0.0.1:4329',
        session: `http://127.0.0.1:4328/session/${accepted.sessionId}`
      })
    );
    await new Promise((resolve) =>
      cancellation.signal.addEventListener('abort', resolve, { once: true })
    );
  }
} catch (error) {
  report.error = error.message;
  process.exitCode = 1;
} finally {
  if (bootstrap) await new Promise((resolve) => bootstrap.close(resolve));
  if (app) await app.close();
  if (provider) {
    provider.closeAllConnections();
    await new Promise((resolve) => provider.close(resolve));
  }
  if (pool) await pool.end();
  if (directory) {
    await rm(directory, { recursive: true, force: true });
    report.attachmentsRemoved = true;
  }
  if (created) {
    await admin.query(`DROP DATABASE "${name}" WITH (FORCE)`);
    report.databaseRemoved =
      (await admin.query('SELECT 1 FROM pg_database WHERE datname=$1', [name])).rowCount === 0;
  }
  await admin.end();
  process.removeListener('SIGINT', stop);
  process.removeListener('SIGTERM', stop);
  process.removeListener('uncaughtException', failed);
  process.removeListener('unhandledRejection', failed);
  await writeFile(
    '.local/unified-plugin-catalog-result.json',
    JSON.stringify(report, null, 2) + '\n',
    { mode: 0o600 }
  );
  console.log(JSON.stringify(report));
}
