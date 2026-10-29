import { createServer, type Server } from 'node:http';
import { randomBytes } from 'node:crypto';
import { mkdtemp, rm, readFile, writeFile, realpath } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { configSchema } from '@keeco/config';
import { newEntityId } from '@keeco/ids';
import { ProviderCredentialResolver } from '@keeco/model-gateway';
import { startPersonalLocal, type PersonalLocalRuntime } from '../apps/api/src/local-entry.js';
import { DocxFormatEngine } from '../packages/plugins/src/builtin/office/service/src/docx-format.js';
import { pptxEngine } from '@keeco/plugins/builtin/office';
import { dataChatSchemas } from '../packages/plugins/src/builtin/data/chat.js';

let runtime: PersonalLocalRuntime, root: string, server: Server;
let headers: Record<string, string>, tenantId: string, userId: string;
let installationId: string;
const key = randomBytes(32);
const wire: Record<string, unknown>[] = [];
const uploaded: string[] = [];
let outerCalls = 0;
const discoveryAttempts = new Set<string>();
let statusOnly = false;
let failDataModel = false;
let ingestOnlyArgs: Record<string, unknown> | null = null;
let uploadedSessionId: string;
let projectFolder: string;
const get = (url: string) => runtime.app.inject({ url, headers });
const post = (url: string, payload: object) =>
  runtime.app.inject({ method: 'POST', url, headers, payload });
const catalog = async () => (await get('/api/v1/session-plugins')).json().items;

beforeAll(async () => {
  root = await mkdtemp(join(tmpdir(), 'keeco-data-chat-'));
  projectFolder = await realpath(await mkdtemp(join(tmpdir(), 'keeco-data-project-')));
  server = createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => {
      const body = JSON.parse(Buffer.concat(chunks).toString());
      wire.push(body);
      if (req.url?.endsWith('embeddings')) {
        res.setHeader('content-type', 'application/json');
        res.end(
          JSON.stringify({
            model: 'embedding',
            data: [{ index: 0, embedding: [1, 0] }],
            usage: { prompt_tokens: 4, total_tokens: 4 }
          })
        );
        return;
      }
      if (!body.stream && !body.messages[1].content.trim().startsWith('{')) {
        res.setHeader('content-type', 'application/json');
        res.end(
          JSON.stringify({
            choices: [{ message: { content: '资料汇总验收' }, finish_reason: 'stop' }],
            usage: { prompt_tokens: 5, completion_tokens: 4, total_tokens: 9 }
          })
        );
        return;
      }
      if (!body.stream && failDataModel) {
        res.writeHead(503, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ error: { message: 'isolated model unavailable' } }));
        return;
      }
      if (!body.stream) {
        const input = JSON.parse(body.messages[1].content);
        const rows = input.catalog as {
          id: string;
          kind: string;
          columns: string[];
          name?: string;
        }[];
        const plan = input.plan
          ? { supported: true, issues: [] }
          : input.question.includes('首开')
            ? {
                findings: [
                  {
                    statement: '材料主题是首开项目主要内容。',
                    citations: [
                      {
                        source: rows.find((r) => r.name === '首开.pptx')!.id,
                        quote: '首开项目主要内容'
                      }
                    ]
                  }
                ],
                steps: [],
                outputs: [],
                ruleCitations: [],
                limitations: [],
                rationale: 'Read the selected project presentation.'
              }
            : {
                findings: [],
                rationale: 'Filter accepted projects, join invoices, then aggregate by currency.',
                limitations: [],
                ruleCitations: [
                  {
                    source: rows.find((r) => r.kind === 'document')!.id,
                    quote: 'Condition: status=accepted'
                  }
                ],
                steps: [
                  {
                    operation: 'filter',
                    id: 'accepted',
                    input: rows.find((r) => r.kind === 'graph')!.id,
                    conditions: [
                      { column: 'relation', operator: 'eq', value: 'status' },
                      { column: 'object', operator: 'eq', value: 'accepted' }
                    ]
                  },
                  {
                    operation: 'join',
                    id: 'invoices',
                    left: 'accepted',
                    right: rows.find((r) => r.columns?.includes('project'))!.id,
                    leftKey: 'subject',
                    rightKey: 'project',
                    rightPrefix: 'invoice.'
                  },
                  {
                    operation: 'join',
                    id: 'amounts',
                    left: 'invoices',
                    right: rows.find((r) => r.columns?.includes('amount'))!.id,
                    leftKey: 'invoice.invoice',
                    rightKey: 'invoice',
                    rightPrefix: 'payment.'
                  },
                  {
                    operation: 'aggregate',
                    id: 'totals',
                    input: 'amounts',
                    groupBy: ['payment.currency'],
                    metrics: [{ name: 'amount', operation: 'sum', column: 'payment.amount' }]
                  }
                ],
                outputs: ['totals']
              };
        res.setHeader('content-type', 'application/json');
        res.end(
          JSON.stringify({
            choices: [{ message: { content: JSON.stringify(plan) } }],
            usage: { prompt_tokens: 10, completion_tokens: 10, total_tokens: 20 }
          })
        );
        return;
      }
      const step = outerCalls;
      const sequence = ingestOnlyArgs
        ? [
            ...(ingestOnlyArgs.projectPath ? [{ name: 'project.files.list', args: {} }] : []),
            { name: 'data.ingest', args: ingestOnlyArgs },
            ...(ingestOnlyArgs.projectPath
              ? [{ name: 'data.query', args: { question: '首开的PPT主要内容有哪些？' } }]
              : [])
          ]
        : statusOnly
          ? [{ name: 'data.status', args: {} }]
          : [
              { name: 'data.status', args: {} },
              { name: 'data.ingest', args: {} },
              { name: 'data.ingest', args: {} },
              { name: 'data.query', args: { question: '已验收项目的应付金额合计是多少？' } }
            ];
      const next = sequence[step];
      const discovered =
        !next ||
        body.tools?.some(
          (entry: { function: { name: string } }) =>
            entry.function.name === next.name.replaceAll('.', '_')
        );
      const unavailable = next && !discovered && discoveryAttempts.has(next.name);
      const call = unavailable
        ? undefined
        : discovered
          ? sequence[outerCalls++]
          : {
              name: 'agent.capabilities',
              args: { names: [next!.name] }
            };
      if (next && !discovered) discoveryAttempts.add(next.name);
      res.writeHead(200, { 'content-type': 'text/event-stream' });
      const event = (delta: unknown, finish_reason: string | null) =>
        res.write(
          `data: ${JSON.stringify({ id: 'chatcmpl-data', object: 'chat.completion.chunk', created: 1, model: 'chat', choices: [{ index: 0, delta, finish_reason }] })}\n\n`
        );
      if (call) {
        event(
          {
            role: 'assistant',
            tool_calls: [
              {
                index: 0,
                id: `data-call-${step}-${discovered ? 'execute' : 'discover'}`,
                type: 'function',
                function: {
                  name: call.name.replaceAll('.', '_'),
                  arguments: JSON.stringify(call.args)
                }
              }
            ]
          },
          null
        );
        event({}, 'tool_calls');
      } else {
        // Echo the actual last tool result, not a hardcoded expected amount.
        const last = body.messages.filter((m: { role: string }) => m.role === 'tool').at(-1);
        event(
          { role: 'assistant', content: `数据处理结果：${last?.content ?? 'missing tool result'}` },
          null
        );
        event({}, 'stop');
      }
      res.end('data: [DONE]\n\n');
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('fixture_port');
  runtime = await startPersonalLocal(
    configSchema.parse({
      identity: {
        mode: 'local-default',
        localOrigin: 'http://127.0.0.1',
        cookieName: 'isolated_data_chat'
      },
      personal: { dataRoot: root },
      logging: { level: 'silent' }
    }),
    {
      admissionRuns: true,
      hostKey: {
        id: 'isolated-data-vault',
        state: async () => 'available',
        current: async () => ({ keyId: 'fixture', key }),
        historical: async () => null,
        close: async () => {},
        chooseProjectDirectory: async () => projectFolder
      }
    }
  );
  const login = await runtime.accounts.localDefault({
    ip: '127.0.0.1',
    userAgent: 'isolated-data-chat'
  });
  headers = {
    host: '127.0.0.1',
    origin: 'http://127.0.0.1',
    cookie: `isolated_data_chat=${login.login.token}`
  };
  tenantId = login.tenantId;
  userId = (await get('/api/v1/me')).json().id;
  const store = runtime.runtime.context.personalLocalModelCatalog.catalog;
  const providerId = newEntityId();
  await store.createProvider({
    id: providerId,
    tenantId,
    providerKey: 'data-fixture',
    name: 'Isolated provider',
    baseUrl: `http://127.0.0.1:${address.port}/v1`,
    credentialRef: new ProviderCredentialResolver(await runtime.secrets!.box()).seal(
      'isolated-key'
    ),
    rpmLimit: 100,
    tpmLimit: null,
    spendLimitMicros: null,
    status: 'active',
    ownerUserId: null
  });
  for (const type of ['chat', 'embedding']) {
    const id = newEntityId();
    await store.createModel({
      id,
      tenantId,
      providerId,
      ownerUserId: null,
      modelId: type,
      legacyModelIds: [],
      upstreamModelId: type,
      upstreamModelName: null,
      baseModelName: null,
      name: type,
      modelVendor: null,
      modelTypes: [type],
      modelFeatures: [],
      protocolCapabilities: null,
      webSearchEnabled: false,
      contextLength: null,
      maxOutputTokens: null,
      modelSource: null,
      pricing: null,
      status: 'enabled'
    });
    await store.createManualRoute({
      tenantId,
      modelCatalogId: id,
      providerId,
      upstreamModelId: type,
      priority: 100,
      weight: 100,
      complianceTags: [],
      protocolCapabilities: null,
      protocol: type === 'chat' ? 'openai.chat' : 'openai.embeddings',
      status: 'enabled'
    });
  }
  for (const name of ['terms.md', 'relations.csv', 'invoices.csv', 'amounts.csv']) {
    const content =
      name === 'terms.md'
        ? new DocxFormatEngine().create('Condition: status=accepted', '').document
        : await readFile(new URL(`./fixtures/data-plugin/${name}`, import.meta.url));
    const form = new FormData();
    form.append(
      'file',
      new Blob([new Uint8Array(content)], {
        type: name.endsWith('.csv')
          ? 'text/csv'
          : 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
      }),
      name === 'terms.md' ? 'terms.docx' : name
    );
    const request = new Request('http://127.0.0.1', { method: 'POST', body: form });
    const upload = await runtime.app.inject({
      method: 'POST',
      url: '/api/v1/agent-attachments',
      headers: { ...headers, 'content-type': request.headers.get('content-type')! },
      payload: Buffer.from(await request.arrayBuffer())
    });
    expect(upload.statusCode, upload.body).toBe(201);
    if (upload.json().status === 'failed')
      await runtime.runtime.context.office.extractAttachmentText(
        { tenantId, userId },
        upload.json().id
      );
    expect(upload.json().status, upload.body).toBe('ready');
    uploaded.push(upload.json().id);
  }
}, 30000);
afterAll(async () => {
  await runtime?.close();
  server?.closeAllConnections();
  if (server) await new Promise<void>((r) => server.close(() => r()));
  if (root) await rm(root, { recursive: true, force: true });
  if (projectFolder) await rm(projectFolder, { recursive: true, force: true });
});

it('starts an ordinary chat with DataMind before ever opening the plugin catalog', async () => {
  statusOnly = true;
  try {
    const run = await turn(false);
    expect(run.status, JSON.stringify(run.failure)).toBe('succeeded');
    expect(
      run
        .binding!.tools.filter((t) => t.capability.startsWith('data.'))
        .map((t) => t.capability)
        .sort()
    ).toEqual(Object.keys(dataChatSchemas).sort());
    expect(JSON.stringify(wire.filter((r) => r.stream).at(-1))).toContain('installationId');
    expect(JSON.stringify(wire.find((r) => r.stream))).toContain(
      '需要时先发现 data.ingest 和 data.query'
    );
  } finally {
    statusOnly = false;
  }
}, 25000);

it('provisions the core plugin once without installation and seals through the existing session API', async () => {
  const [first, second] = await Promise.all([catalog(), catalog()]);
  const item = first.find((row: { packageKey: string }) => row.packageKey === 'keeco-data');
  expect(item).toMatchObject({
    selectable: true,
    defaultForSession: true,
    lifecycle: { action: 'disable' }
  });
  expect(second.find((row: { packageKey: string }) => row.packageKey === 'keeco-data')).toEqual(
    item
  );
  const attempts = await Promise.all([
    post('/api/v1/session-plugins/lifecycle', {
      ...item.lifecycle,
      action: 'install',
      controlVersion: null
    }),
    post('/api/v1/session-plugins/lifecycle', {
      ...item.lifecycle,
      action: 'install',
      controlVersion: null
    })
  ]);
  for (const r of attempts) expect(r.statusCode, r.body).toBe(200);
  installationId = attempts[0]!.json().installation.id;
  expect(attempts[1]!.json().installation.id).toBe(installationId);
  const ready = (await catalog()).find(
    (row: { packageKey: string }) => row.packageKey === 'keeco-data'
  );
  expect(ready.selectable).toBe(true);
  expect([...ready.selection.operations].sort()).toEqual(Object.keys(dataChatSchemas).sort());
  expect(
    (
      await post('/api/v1/session-plugins/compose', {
        plugins: [{ ...ready.selection, operations: ['toString'] }]
      })
    ).statusCode
  ).toBe(422);
  expect(
    (await post('/api/v1/session-plugins/compose', { plugins: [ready.selection] })).statusCode
  ).toBe(200);
  expect(
    (
      await post('/api/v1/session-plugins/compose', {
        plugins: [{ ...ready.selection, config: { accountId: newEntityId() } }]
      })
    ).statusCode
  ).toBe(422);
});

async function turn(
  selected = true,
  existingSessionId?: string,
  timeoutMs = 15000,
  projectId?: string
) {
  outerCalls = 0;
  discoveryAttempts.clear();
  const item = selected
    ? (await catalog()).find((row: { packageKey: string }) => row.packageKey === 'keeco-data')
    : undefined;
  const draft = await post('/api/v1/session-drafts', {});
  const previousRunId = existingSessionId
    ? (await get(`/api/v1/sessions/${existingSessionId}`)).json().session.mainRunId
    : null;
  const response = await post('/api/v1/session-inputs', {
    submissionToken: draft.json().submissionToken,
    ...(existingSessionId ? { sessionId: existingSessionId } : {}),
    ...(projectId ? { projectId } : {}),
    kind: 'advance',
    text: '接入指定资料并计算已验收项目的金额，返回原文依据。',
    ...(!statusOnly ? { attachmentVersionIds: uploaded } : {}),
    plugins: selected ? [item.selection] : [],
    modelId: 'chat',
    executionOptions: { approvalMode: 'full_access' }
  });
  expect(response.statusCode, response.body).toBeLessThan(300);
  const sessionId = response.json().sessionId;
  const deadline = Date.now() + timeoutMs;
  let last;
  while (Date.now() < deadline) {
    const session = (await get(`/api/v1/sessions/${sessionId}`)).json().session;
    if (session.mainRunId && session.mainRunId !== previousRunId) {
      last = await runtime.runs!.store.getRun(session.mainRunId);
      if (last && ['succeeded', 'failed', 'canceled'].includes(last.status)) return last;
    }
    await new Promise((r) => setTimeout(r, 30));
  }
  throw new Error(
    `chat did not settle: ${JSON.stringify({
      status: last?.status,
      failure: last?.failure,
      usage: last?.usage,
      recent: wire.slice(-5).map((request) => ({
        model: request.model,
        stream: request.stream,
        messages: ((request.messages ?? []) as { role: string; content?: unknown }[])
          .filter((message) => message.role === 'tool' || message.role === 'assistant')
          .slice(-3)
      }))
    })}`
  );
}
it('uploads files through the real API and ingests with empty arguments, automatic types, replay and original evidence', async () => {
  // This end-to-end case parses and rechecks DOCX plus three CSV attachments.
  const run = await turn(false, undefined, 45000);
  uploadedSessionId = run.input.sessionContext!.sessionId;
  expect(run.status, JSON.stringify(run.failure)).toBe('succeeded');
  const exposed = wire
    .filter((r) => r.stream)
    .flatMap((r) =>
      ((r.tools as { function: { name: string } }[]) ?? []).map((t) => t.function.name)
    );
  expect(exposed).toContain('data_query');
  const toolText = JSON.stringify(
    (wire.filter((r) => r.stream).at(-1)?.messages as { role: string }[]).filter(
      (m) => m.role === 'tool'
    )
  );
  expect(toolText).toContain('0.30');
  expect(toolText).toContain('rechecked');
  expect(toolText).toContain('model-reviewed');
  expect(toolText).toContain('replayed\\":true');
  expect(toolText).toContain('artifact');
  expect(toolText).toContain('office-inspect-v2');
  expect(
    (await runtime.runtime.context.sqliteDatabase.query('SELECT * FROM data_heads')).rows
  ).toHaveLength(4);
  await expect
    .poll(async () => (await get(`/api/v1/sessions/${uploadedSessionId}`)).json().session.title)
    .toBe('资料汇总验收');
  const traces = (
    await runtime.runtime.context.sqliteDatabase.query('SELECT record FROM data_model_traces')
  ).rows.map((r) => JSON.parse(String(r.record)));
  expect(traces.length).toBeGreaterThanOrEqual(4);
  expect(traces.every((r) => r.status === 'succeeded')).toBe(true);
  expect(traces.filter((r) => r.responseSummary.usageReported).length).toBeGreaterThanOrEqual(3);
  expect(traces.find((r) => !r.responseSummary.usageReported)).toMatchObject({
    promptTokens: 5,
    totalTokens: 9
  });
}, 60000);
it('preserves query failure and explicitly prevents treating unverified arithmetic as DataMind success', async () => {
  failDataModel = true;
  statusOnly = false;
  try {
    const run = await turn(false, uploadedSessionId, 45000);
    expect(run.status).toBe('succeeded'); // The outer fixture echoes the tool failure, not a successful query.
    const messages = wire.filter((r) => r.stream).at(-1)!.messages as {
      role: string;
      content: string;
    }[];
    const result = messages.filter((m) => m.role === 'tool').at(-1)!.content;
    expect(result).toContain('Error:');
    expect(result).toContain('DataMind 查询未完成');
    expect(result).toContain('不得将自行计算或附件预览作为成功核验');
  } finally {
    failDataModel = false;
  }
}, 60000);
it('reuses an uploaded file by filename in the next chat turn without uploading or supplying IDs', async () => {
  statusOnly = true;
  ingestOnlyArgs = { filename: 'terms.docx' };
  try {
    const run = await turn(true, uploadedSessionId);
    expect(run.status, JSON.stringify(run.failure)).toBe('succeeded');
    const messages = wire.filter((r) => r.stream).at(-1)!.messages as {
      role: string;
      content: string;
    }[];
    const result = JSON.parse(messages.filter((m) => m.role === 'tool').at(-1)!.content);
    expect(result).toMatchObject({
      status: 'ready',
      files: [{ name: 'terms.docx', replayed: true }]
    });
    expect(
      (await runtime.runtime.context.sqliteDatabase.query('SELECT * FROM data_heads')).rows
    ).toHaveLength(4);
  } finally {
    ingestOnlyArgs = null;
  }
}, 25000);
it('does not discover uploaded files from another chat merely by guessing their filename', async () => {
  statusOnly = true;
  ingestOnlyArgs = { filename: 'terms.docx' };
  try {
    const run = await turn();
    expect(run.status).toBe('succeeded');
    const messages = wire.filter((r) => r.stream).at(-1)!.messages as {
      role: string;
      content: string;
    }[];
    const result = JSON.parse(messages.filter((m) => m.role === 'tool').at(-1)!.content);
    expect(result.status).toBe('needs_input');
    expect(result.files).toBeUndefined();
  } finally {
    ingestOnlyArgs = null;
  }
}, 25000);
it('ingests a real project PPTX without attachments and includes project context on the model wire', async () => {
  await writeFile(
    join(projectFolder, '首开.pptx'),
    pptxEngine.create('首开项目主要内容', '').document
  );
  const selection = (await post('/api/v1/projects/local-folder/choose', {})).json().selection;
  const created = await post('/api/v1/projects/local-folder/create', {
    name: '外部交流',
    commandKey: 'project-ppt',
    selectionToken: selection.token
  });
  expect(created.statusCode, created.body).toBe(200);
  // Grant the two independent file capabilities through the real authorization owner.
  // DataMind authorization alone must never silently authorize filesystem access.
  const capabilities = (await get('/api/v1/account/capability-authorizations')).json().capabilities;
  for (const capability of ['project.files.list', 'project.files.read']) {
    const definition = capabilities.find((item: { id: string }) => item.id === capability);
    const granted = await post('/api/v1/account/capability-settings', {
      capability,
      revision: definition.settingsRevision,
      enabled: true
    });
    expect(granted.statusCode, granted.body).toBe(200);
  }
  const priorStatusOnly = statusOnly;
  statusOnly = true;
  ingestOnlyArgs = { projectPath: '首开.pptx' };
  try {
    const run = await turn(true, undefined, 25000, created.json().project.id);
    expect(run.status, JSON.stringify(run.failure)).toBe('succeeded');
    const messages = wire.filter((r) => r.stream).at(-1)!.messages as {
      role: string;
      content: string;
    }[];
    expect(JSON.stringify(messages)).toContain('keeco.project-context.v1');
    expect(JSON.stringify(messages)).toContain('project.files.list');
    const result = messages
      .filter((m) => m.role === 'tool')
      .map((m) => JSON.parse(m.content))
      .find((value) => value.status === 'ready');
    expect(result).toMatchObject({
      status: 'ready',
      files: [
        {
          name: '首开.pptx',
          source: {
            resource: { owner: 'project-file' },
            extraction: { parserVersion: 'office-inspect-v2' }
          }
        }
      ]
    });
    const stored = (
      await runtime.runtime.context.sqliteDatabase.query(
        "SELECT c.text FROM data_generations g JOIN data_generation_content c ON c.generation_id=g.id WHERE json_extract(g.representation,'$.source.resource.owner')='project-file'"
      )
    ).rows;
    expect(stored).toHaveLength(1);
    expect(String(stored[0]!.text)).toContain('首开项目主要内容');
    const answer = JSON.parse(messages.filter((m) => m.role === 'tool').at(-1)!.content);
    expect(answer).toMatchObject({
      status: 'supported',
      sources: [expect.objectContaining({ quote: '首开项目主要内容' })]
    });
    expect(JSON.stringify(answer.findings)).toContain('首开项目主要内容');
    ingestOnlyArgs = null;
    const unrelated = await turn();
    expect(unrelated.status, JSON.stringify(unrelated.failure)).toBe('succeeded');
    const unrelatedMessages = wire.filter((r) => r.stream).at(-1)!.messages as {
      role: string;
      content: string;
    }[];
    const status = JSON.parse(unrelatedMessages.filter((m) => m.role === 'tool').at(-1)!.content);
    expect(status.sources).toHaveLength(4);
    expect(JSON.stringify(status)).not.toContain('首开.pptx');
  } finally {
    ingestOnlyArgs = null;
    statusOnly = priorStatusOnly;
  }
}, 60000);

it('stop/re-enable updates discovery without reselection and rejects stale lifecycle writes', async () => {
  const item = (await catalog()).find(
    (row: { packageKey: string }) => row.packageKey === 'keeco-data'
  );
  const response = await post('/api/v1/session-plugins/lifecycle', item.lifecycle);
  expect(response.statusCode, response.body).toBe(200);
  expect((await post('/api/v1/session-plugins/lifecycle', item.lifecycle)).statusCode).toBe(409);
  const stopped = (await catalog()).find(
    (row: { packageKey: string }) => row.packageKey === 'keeco-data'
  );
  expect(stopped.selectable).toBe(false);
  statusOnly = true;
  const ordinary = await turn(false);
  expect(ordinary.status).toBe('succeeded');
  expect(ordinary.binding!.tools.some((t) => t.capability.startsWith('data.'))).toBe(false);
  expect(
    (await post('/api/v1/session-plugins/compose', { plugins: [item.selection] })).statusCode
  ).toBe(422);
  expect((await post('/api/v1/session-plugins/lifecycle', stopped.lifecycle)).statusCode).toBe(200);
  expect(
    (await post('/api/v1/session-plugins/compose', { plugins: [item.selection] })).statusCode
  ).toBe(200);
  statusOnly = true;
  const run = await turn();
  expect(run.status, JSON.stringify(run.failure)).toBe('succeeded');
  expect(JSON.stringify(wire.filter((r) => r.stream).at(-1))).toContain(installationId);
}, 25000);

it('preserves installation, original references and capability grants across a real host restart', async () => {
  await runtime.close();
  runtime = await startPersonalLocal(
    configSchema.parse({
      identity: {
        mode: 'local-default',
        localOrigin: 'http://127.0.0.1',
        cookieName: 'isolated_data_chat'
      },
      personal: { dataRoot: root },
      logging: { level: 'silent' }
    }),
    {
      admissionRuns: true,
      hostKey: {
        id: 'isolated-data-vault',
        state: async () => 'available',
        current: async () => ({ keyId: 'fixture', key }),
        historical: async () => null,
        close: async () => {}
      }
    }
  );
  const login = await runtime.accounts.localDefault({
    ip: '127.0.0.1',
    userAgent: 'isolated-data-chat-restart'
  });
  headers = {
    host: '127.0.0.1',
    origin: 'http://127.0.0.1',
    cookie: `isolated_data_chat=${login.login.token}`
  };
  expect((await get('/api/v1/me')).json().id).toBe(userId);
  const items = await catalog();
  expect(
    items.find((row: { packageKey: string }) => row.packageKey === 'keeco-data').selectable
  ).toBe(true);
  const db = runtime.runtime.context.sqliteDatabase;
  expect((await db.query('SELECT * FROM trusted_service_runs WHERE closed=0')).rows).toHaveLength(
    0
  );
  statusOnly = true;
  const run = await turn();
  expect(run.status, JSON.stringify(run.failure)).toBe('succeeded');
  const last = wire.filter((r) => r.stream).at(-1)?.messages as { role: string; content: string }[];
  const result = JSON.parse(last.filter((m) => m.role === 'tool').at(-1)!.content);
  expect(result.installationId).toBe(installationId);
  expect(result.sources).toHaveLength(4);
}, 25000);

it('honors individual capability revocation and never restores it on installation replay', async () => {
  const all = (await get('/api/v1/account/capability-authorizations')).json().capabilities;
  const capability = all.find((c: { id: string }) => c.id === 'data.status');
  expect(capability.enabled).toBe(true);
  expect(
    (
      await post('/api/v1/account/capability-settings/batch', {
        enabled: false,
        items: [
          {
            capability: capability.id,
            revision: capability.settingsRevision,
            definitionDigest: capability.definitionDigest
          }
        ]
      })
    ).statusCode
  ).toBe(200);
  const response = await post('/api/v1/session-plugins/lifecycle', {
    packageKey: 'keeco-data',
    action: 'install',
    controlVersion: null
  });
  expect(response.statusCode, response.body).toBe(200);
  const after = (await get('/api/v1/account/capability-authorizations'))
    .json()
    .capabilities.find((c: { id: string }) => c.id === 'data.status');
  expect(after.enabled).toBe(false);
  statusOnly = true;
  const run = await turn();
  expect(run.status).toBe('succeeded'); // Outer fixture reports the denial; this is not data success.
  const last = wire.filter((r) => r.stream).at(-1)?.messages as { role: string; content: string }[];
  const result = last.filter((m) => m.role === 'tool').at(-1)!.content;
  expect(result).toMatch(/Error:|未获允许|授权|unavailable|denied/);
  expect(result).not.toContain('sources');
}, 25000);

it('rejects unauthenticated installation and cross-scope installation requests', async () => {
  const response = await runtime.app.inject({
    method: 'POST',
    url: '/api/v1/session-plugins/lifecycle',
    headers: { host: '127.0.0.1', origin: 'http://127.0.0.1' },
    payload: { packageKey: 'keeco-data', action: 'install', controlVersion: null }
  });
  expect(response.statusCode).toBe(401);
  const installed = (await get(`/api/v1/standard-plugins/installations/${installationId}`)).json();
  const foreign = await post('/api/v1/standard-plugins/installations', {
    packageId: installed.revision.packageId,
    idempotencyKey: 'foreign',
    scopeKind: 'user',
    scopeId: newEntityId()
  });
  expect(foreign.statusCode).toBe(403);
  expect(
    (
      await post('/api/v1/session-plugins/lifecycle', {
        packageKey: 'keeco-data',
        action: 'install',
        controlVersion: null,
        accountId: newEntityId()
      })
    ).statusCode
  ).toBe(400);
});

it('excludes revoked capability defaults while retaining the other authorized operations', async () => {
  statusOnly = true;
  const run = await turn(false);
  expect(run.status).toBe('succeeded');
  expect(
    run
      .binding!.tools.filter((t) => t.capability.startsWith('data.'))
      .map((t) => t.capability)
      .sort()
  ).toEqual(
    Object.keys(dataChatSchemas)
      .filter((id) => id !== 'data.status')
      .sort()
  );
});
it('creates a fresh installation after revocation while preserving explicit capability denial', async () => {
  const installed = (await get(`/api/v1/standard-plugins/installations/${installationId}`)).json();
  const revoke = await post(`/api/v1/standard-plugins/installations/${installationId}/revoke`, {
    expectedControlVersion: installed.installation.controlVersion
  });
  expect(revoke.statusCode, revoke.body).toBe(200);
  const item = (await catalog()).find(
    (row: { packageKey: string }) => row.packageKey === 'keeco-data'
  );
  expect(item.lifecycle.action).toBe('install');
  const ordinary = await turn(false);
  expect(ordinary.status).toBe('succeeded');
  expect(ordinary.binding!.tools.some((t) => t.capability.startsWith('data.'))).toBe(false);
  expect(item.selectable).toBe(false);
  expect(
    (await catalog()).find((row: { packageKey: string }) => row.packageKey === 'keeco-data')
      .lifecycle.action
  ).toBe('install');
  const reinstall = await post('/api/v1/session-plugins/lifecycle', item.lifecycle);
  expect(reinstall.statusCode, reinstall.body).toBe(200);
  expect(reinstall.json().installation.id).not.toBe(installationId);
  const after = (await get('/api/v1/account/capability-authorizations'))
    .json()
    .capabilities.find((c: { id: string }) => c.id === 'data.status');
  expect(after.enabled).toBe(false);
});
