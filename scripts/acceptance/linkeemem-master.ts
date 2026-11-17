/** Run with a Python venv containing the pinned upstream checkout's dependencies.
 * Starts a real master HTTP server on loopback with fresh data, no model keys. */
import assert from 'node:assert/strict';
import Fastify from 'fastify';
import { spawn, execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { createInterface } from 'node:readline';
import { startMcpDshToolSync } from '@keeco/execution-plane';
import type { ToolDefinition } from '@keeco/harness/runtime/tools';
import { createPluginTarget } from '@keeco/agent-runtime';
import { createMcpPluginExecutorResolver } from '@keeco/protocol-mcp';
import { linKeeMemConnection } from '@keeco/plugins/builtin/memory/public';
import {
  readMemoryLibrary,
  registerMemoryLibraryContent
} from '../../apps/api/src/memory-library-content.js';
import { SqliteDatabase } from '@keeco/storage/local';
import { isEntityId, newEntityId } from '@keeco/ids';
import { openExperienceIds } from '../../apps/api/src/memory-library-experience-ids.js';
import { customMcpSupply } from '../../apps/api/src/custom-mcp-connector.js';
import { StandardMcpSession } from '../../apps/api/src/standard-mcp-session.js';
import {
  actor,
  principal,
  harness,
  installPackage,
  invocationFor
} from '../../tests/fixtures/mcp-installed/helpers.js';

const [repository, python] = process.argv.slice(2);
assert(
  repository && python,
  'Usage: tsx scripts/acceptance/linkeemem-master.ts <upstream checkout> <venv python>'
);
const commit = '56f22f2439e1cf904f194ff5a0fffca4fbc571c6';
assert.equal(
  execFileSync('git', ['-C', repository, 'rev-parse', 'HEAD'], { encoding: 'utf8' }).trim(),
  commit
);
assert.equal(
  execFileSync('git', ['-C', repository, 'status', '--porcelain', '--', 'src/linkeemem'], {
    encoding: 'utf8'
  }).trim(),
  ''
);
const root = await mkdtemp(join(tmpdir(), 'keeco-linkeemem-acceptance-'));
const token = randomBytes(32).toString('hex');
const h = harness();
const host = await SqliteDatabase.open(join(root, 'host.sqlite'));
const embeddings = Fastify();
// Equal vectors make the source filter, not ranking quality, determine which document matches.
embeddings.post<{ Body: { input: string[] } }>('/v1/embeddings', (request) => ({
  data: request.body.input.map((_, index) => ({ index, embedding: [1, 0, 0, 0] }))
}));
const embeddingEndpoint = await embeddings.listen({ host: '127.0.0.1', port: 0 });
const server = spawn(
  resolve(python),
  [
    '-u',
    '-c',
    `
import json, os
from linkeemem.http_server import Handler, LinKeeHTTPServer
from linkeemem.http_transport import HttpTransport
from linkeemem.server import build_app
app = build_app()
server = LinKeeHTTPServer(('127.0.0.1', 0), Handler)
server.transport = HttpTransport(app, os.environ['LINKEE_MCP_TOKEN'])
catalog = app.handle({'id': 1, 'method': 'tools/list'})['result']['tools']
print(json.dumps({'port': server.server_port, 'names': [tool['name'] for tool in catalog]}), flush=True)
server.serve_forever()
`
  ],
  {
    cwd: root,
    env: {
      PATH: process.env.PATH,
      HOME: root,
      PYTHONPATH: join(resolve(repository), 'src'),
      PYTHONNOUSERSITE: '1',
      PYTHONDONTWRITEBYTECODE: '1',
      LINKEE_DATA_ROOT: join(root, 'memory'),
      SKILL_EVOLUTION_DATA_DIR: join(root, 'evolution'),
      LINKEE_MCP_TOKEN: token,
      LINKEE__EMBEDDING__API_BASE: embeddingEndpoint + '/v1',
      LINKEE__EMBEDDING__DIMENSION: '4',
      LINKEE__EMBEDDING__API_KEY: 'isolated-test',
      ANONYMIZED_TELEMETRY: 'False'
    },
    stdio: ['ignore', 'pipe', 'inherit']
  }
);
const exited = once(server, 'close');
const lines = createInterface({ input: server.stdout });
const api = Fastify();
try {
  const ready = await Promise.race([
    once(lines, 'line', { signal: AbortSignal.timeout(30000) }).then(
      ([line]) => JSON.parse(line) as { port: number; names: string[] }
    ),
    exited.then(() => {
      throw new Error('LinKeeMem exited before serving its catalog');
    })
  ]);
  const url = 'http://127.0.0.1:' + ready.port + '/mcp';
  const { supply } = customMcpSupply(actor, {
    integration: linKeeMemConnection.serverName,
    name: 'Acceptance library',
    transport: 'streamable-http',
    url,
    idempotencyKey: 'library'
  });
  const { revision, row } = await installPackage(h, supply, {
    scopeKind: 'user',
    scopeId: actor.subjectId
  });
  const componentId = revision.components[0]!.id;
  const session = new StandardMcpSession(
    h.service,
    h.owner,
    h.installedStore,
    createPluginTarget([], undefined, [createMcpPluginExecutorResolver(h.owner)]),
    principal.workspaceId
  );
  registerMemoryLibraryContent(
    api,
    session,
    () => actor,
    'http-session',
    await openExperienceIds(host)
  );
  const experience = (payload: Record<string, unknown>) =>
    api.inject({
      method: 'POST',
      url: '/api/v1/standard-plugins/mcp-registrations/' + row.id + '/experience',
      payload
    });
  assert.equal((await experience({ action: 'list' })).statusCode, 403);
  const catalog = () => session.catalog({ tenantId: actor.tenantId, userId: actor.subjectId });
  assert.equal((await catalog())[0]?.sessionExecution, undefined);
  const approval = await h.owner.approve({
    principal,
    installationId: row.id,
    componentId,
    packageDigest: revision.digest,
    expectedRevision: null,
    url,
    addresses: ['127.0.0.1'],
    allowPrivateNetwork: true,
    profile: linKeeMemConnection.profile,
    headers: { Authorization: 'Bearer ' + token }
  });
  const enabled = await h.service.enable(actor, row.id, row.controlVersion);
  const selection = (await catalog())[0]?.sessionExecution?.selection;
  assert(selection && 'installationId' in selection);
  const user = {
    tenantId: actor.tenantId,
    workspaceId: principal.workspaceId,
    subject: { kind: 'user' as const, id: actor.subjectId },
    source: 'http-session' as const,
    delegatedBy: null
  };
  const [tool] = await session.compose(user, selection);
  assert(tool);
  assert.deepEqual([...tool.operations].sort(), [...ready.names].sort());
  const registered: ToolDefinition[] = [];
  const sync = startMcpDshToolSync({
    owner: h.owner,
    pollMs: 0,
    register: (definitions) => {
      registered.push(...definitions);
      return () => {};
    }
  });
  try {
    assert.deepEqual(
      registered.map((definition) => definition.executionPin?.operation).sort(),
      [...ready.names].sort()
    );
    assert.equal(new Set(registered.map((definition) => definition.name)).size, ready.names.length);
    assert(registered.every((definition) => /^[a-zA-Z0-9_-]{1,64}$/.test(definition.name)));
  } finally {
    sync.stop();
  }
  let serial = 0;
  const invoke = (name: string, args: Record<string, unknown>) =>
    h.owner.call(
      { ...invocationFor(enabled, revision, { callId: 'library-' + ++serial }), tool },
      componentId,
      name,
      args
    );
  const call = async (name: string, args: Record<string, unknown>) => {
    const { record } = await invoke(name, args);
    assert.equal(record.state, 'succeeded', JSON.stringify(record.result));
    assert(!JSON.stringify(record.result).includes(token));
    const result = record.result as { structuredContent: Record<string, unknown> };
    return result.structuredContent;
  };
  const browse = (read: Parameters<typeof readMemoryLibrary>[3]) =>
    readMemoryLibrary(session, actor, row.id, read, 'http-session');
  await assert.rejects(
    readMemoryLibrary(
      session,
      { ...actor, subjectId: 'other-owner' },
      row.id,
      { view: 'graph' },
      'http-session'
    )
  );
  const write = await call('operation_begin', { mode: 'write' });
  try {
    const graph = await call('graph_upsert_triples', {
      operation_id: write.operation_id,
      triples: [{ subject: 'Lantern', relation: 'illuminates', object: 'Harbour' }]
    });
    assert.equal((graph.results as { status: string }[])[0]?.status, 'stored');
  } finally {
    await call('operation_close', { operation_id: write.operation_id });
  }
  assert.deepEqual(await browse({ view: 'neighbors', entity: 'Lantern' }), {
    view: 'neighbors',
    entity: 'Lantern',
    truncated: false,
    edges: [{ source: 'Lantern', relation: 'illuminates', target: 'Harbour' }]
  });
  assert.deepEqual(await browse({ view: 'documents' }), { view: 'documents', items: [] });
  const uploads = join(root, 'memory', 'data', 'profiles', 'shared', 'uploads');
  await mkdir(uploads, { recursive: true });
  const selected = 'uploads/probe.md';
  const writeDocs = await call('operation_begin', { mode: 'write' });
  try {
    for (const file of ['probe.md', 'other.md']) {
      await writeFile(join(uploads, file), 'Lantern inspection for ' + file);
      const ingested = await call('kb_add_file', {
        operation_id: writeDocs.operation_id,
        path: 'uploads/' + file
      });
      assert.equal(
        (ingested.results as { status: string }[])[0]?.status,
        'stored',
        JSON.stringify(ingested)
      );
    }
  } finally {
    await call('operation_close', { operation_id: writeDocs.operation_id });
  }
  const documents = await browse({ view: 'documents' });
  assert(documents.view === 'documents' && documents.items.some((item) => item.path === selected));
  const passages = await browse({
    view: 'passages',
    query: 'Lantern inspection',
    source: selected
  });
  assert(passages.view === 'passages' && passages.results.length > 0);
  assert(passages.results.every((hit) => hit.source === selected && hit.text.includes('probe.md')));
  const saved = await call('memory_save', { content: 'isolated-lantern', kind: 'decision' });
  assert.equal(saved.kind, 'decision');
  const hits = await call('memory_recall', { query: 'lantern' });
  const recalled = (hits.results as { id: string; content: string }[]).find(
    (hit) => hit.content === 'isolated-lantern'
  );
  assert(recalled?.id);
  const memory = await browse({ view: 'memories', query: 'lantern' });
  assert(memory.view === 'memories' && memory.results.some((hit) => hit.id === recalled.id));

  const rollup = await call('memory_rollup', { query: 'lantern' });
  assert.equal(rollup.needsModel, true);
  await call('memory_forget', { id: recalled.id, hard: true });
  assert.doesNotMatch(
    JSON.stringify(await call('memory_recall', { query: 'lantern' })),
    /isolated-lantern/
  );
  const shortcut = await call('shortcut_create', { description: 'isolated shortcut' });
  assert.match(JSON.stringify(await call('shortcut_list', {})), /isolated shortcut/);
  await call('shortcut_delete', { id: shortcut.id });
  await call('evolution_status', {});
  const operation = await call('operation_begin', { mode: 'read', pin_workspace: false });
  const operationArgs = { operation_id: operation.operation_id };
  try {
    for (const name of ['db_list_tables', 'graph_schema', 'kb_list_documents', 'skill_list'])
      await call(name, operationArgs);
  } finally {
    await call('operation_close', operationArgs);
  }
  const entry = {
    title: 'Check an interview quote',
    context: 'When editing a transcript.',
    procedure: 'Compare the quote with the recording.'
  };
  const key = newEntityId();
  const create = { action: 'create', idempotencyKey: key, experience: entry };
  assert.equal((await experience({ ...create, id: key })).statusCode, 400);
  assert.equal(
    (await experience({ action: 'create', id: key, experience: entry })).statusCode,
    400
  );
  const response = await experience(create);
  assert.equal(response.statusCode, 200, response.body);
  const { id } = response.json<{ id: string }>();
  assert(isEntityId(id) && id !== key);
  assert.deepEqual((await experience(create)).json(), { id });
  assert.equal(
    (await experience({ ...create, experience: { ...entry, title: 'Changed' } })).statusCode,
    409
  );
  assert.equal((await experience({ action: 'detail', id: key })).statusCode, 404);
  assert.deepEqual((await experience({ action: 'list' })).json().items, [
    { id, title: entry.title }
  ]);
  assert.deepEqual((await experience({ action: 'detail', id })).json(), { id, ...entry });
  const saveSkill = { action: 'saveSkill', id, name: 'check-interview-quote' };
  assert.deepEqual((await experience(saveSkill)).json(), { name: saveSkill.name });
  assert.deepEqual((await experience(saveSkill)).json(), { name: saveSkill.name });
  const manifest = (await experience({ action: 'skill', name: saveSkill.name })).json();
  assert.equal(manifest.experienceId, id);
  assert.ok(manifest.body.includes(entry.procedure));
  await h.owner.revokeApproval({
    principal,
    installationId: row.id,
    componentId,
    packageDigest: revision.digest,
    expectedRevision: approval.revision
  });
  assert.equal((await catalog())[0]?.sessionExecution, undefined);
  assert.equal((await experience(saveSkill)).statusCode, 403);
  await assert.rejects(browse({ view: 'graph' }));
  await assert.rejects(invoke('memory_recall', { query: 'lantern' }));
  console.log(
    'Passed: %s master tools bound; uploaded document search scoped; experience retries and source-linked Skill verified; revocation fenced the session.',
    ready.names.length
  );
} finally {
  await api.close();
  await embeddings.close();
  await host.close();
  lines.close();
  server.kill();
  await exited.catch(() => {});
  await h.owner.close();
  await rm(root, { recursive: true, force: true });
}
