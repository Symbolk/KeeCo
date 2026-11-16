import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { randomBytes } from 'node:crypto';
import {
  lstat,
  mkdir,
  mkdtemp,
  readFile,
  realpath,
  rm,
  symlink,
  unlink,
  writeFile
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client';
import { NotificationService, SqliteNotificationStore } from '@keeco/notifications';
import { configSchema } from '@keeco/config';
import { discoverCodexExecutable } from '@keeco/plugins/builtin/external-agents';
import { expect, it } from 'vitest';
import { newEntityId } from '@keeco/ids';
import { startPersonalLocal } from '../apps/api/src/local-entry.js';
import { AgentRpc } from '../packages/plugins/src/builtin/external-agents/rpc.js';

const codex = await discoverCodexExecutable(process.env.PATH);
async function fixture() {
  const root = await mkdtemp(join(tmpdir(), 'keeco-framework-')),
    home = join(root, 'home'),
    project = join(root, 'project');
  await Promise.all([
    mkdir(home),
    mkdir(project),
    mkdir(join(home, '.codex'), { recursive: true })
  ]);
  const key = randomBytes(32);
  const config = configSchema.parse({
    identity: {
      mode: 'local-default',
      localOrigin: 'http://127.0.0.1',
      cookieName: 'isolated_framework'
    },
    personal: { dataRoot: join(root, 'data') },
    artifacts: { directory: join(root, 'attachments') },
    logging: { level: 'silent' }
  });
  const options = {
    admissionRuns: true,
    userTerminalHome: home,
    hostKey: {
      id: 'test',
      state: async () => 'available' as const,
      current: async () => ({ keyId: 'test', key }),
      historical: async () => null,
      close: async () => {},
      chooseProjectDirectory: async () => project
    }
  };
  let host = await startPersonalLocal(config, options);
  const boot = await host.owners.bootstrap({ ip: '127.0.0.1', userAgent: 'framework-test' });
  const headers = {
    host: '127.0.0.1',
    origin: 'http://127.0.0.1',
    cookie: 'isolated_framework=' + boot.token
  };
  return {
    home,
    project,
    owner: boot.owner,
    database: host.runtime.context.sqliteDatabase,
    seedNotification: async (title: string) => {
      const service = new NotificationService(
        await SqliteNotificationStore.open(host.runtime.context.sqliteDatabase)
      );
      return service.create({
        tenantId: boot.owner.tenantId,
        userId: boot.owner.userId,
        title,
        sourceKey: 'test-mcp',
        body: 'Private content',
        level: 'info',
        actionLabel: '',
        actionRoute: ''
      });
    },
    get: (url: string) => host.app.inject({ url, headers }),
    post: (url: string, payload: object) =>
      host.app.inject({ method: 'POST', url, payload, headers }),
    restart: async () => {
      await host.close();
      host = await startPersonalLocal(config, options);
    },
    close: async () => {
      await host.close();
      await rm(root, { recursive: true, force: true });
    }
  };
}
it.skipIf(!codex)(
  'imports a real Codex skill with provenance, updates the same installation, and exports only a removable owned project symlink',
  async () => {
    const f = await fixture();
    try {
      const root = '/api/v1/standard-plugins/frameworks';
      const source = join(f.home, '.agents', 'skills', 'shared-example');
      const manifest =
        '---\nname: shared-example\ndescription: Isolated example skill for KeeCo integration tests.\n---\nRead references/sample.txt.\n';
      await mkdir(join(source, 'references'), { recursive: true });
      await writeFile(join(source, 'SKILL.md'), manifest);
      await writeFile(join(source, 'references', 'sample.txt'), 'first');
      const post = async (endpoint: string, body: object = {}) => {
        const response = await f.post(root + endpoint, body);
        expect(response.statusCode, response.body).toBe(200);
        return response.json();
      };
      const scan = () => post('/scan', { framework: 'codex' });
      const candidate = (await scan()).find((r: { name: string }) => r.name === 'shared-example');
      expect(candidate).toMatchObject({ state: 'available', scope: 'user', enabled: true });
      const add = () => post('/import', { framework: 'codex', key: candidate.key });
      const first = await add();
      expect(first.installation.observedState).toBe('active');
      const inventory = (
        await f.get('/api/v1/standard-plugins/installations?inventory=skills')
      ).json();
      expect(
        inventory.find(
          (row: { installation: { id: string } }) => row.installation.id === first.installation.id
        )?.skillOrigin
      ).toBe('Codex');
      expect((await add()).installation.id).toBe(first.installation.id);
      expect((await scan()).find((r: { key: string }) => r.key === candidate.key).state).toBe(
        'installed'
      );
      await writeFile(join(source, 'references', 'sample.txt'), 'second');
      expect((await scan()).find((r: { key: string }) => r.key === candidate.key).state).toBe(
        'updated'
      );
      const updated = await add();
      expect(updated.installation.id).toBe(first.installation.id);
      expect(updated.installation.observedState).toBe('active');
      expect(updated.packageId).not.toBe(first.packageId);
      await f.restart();
      const origin = await f.get(root + '/origin/' + updated.packageId);
      expect(origin.json().origin).toMatchObject({ framework: 'codex', scope: 'user' });
      await symlink(join(source, 'SKILL.md'), join(source, 'alias'));
      expect(
        (await f.post(root + '/import', { framework: 'codex', key: candidate.key })).statusCode
      ).toBe(409);
      await unlink(join(source, 'alias'));
      const link = {
        framework: 'codex',
        packageId: updated.packageId,
        component: 'skill:shared-example'
      };
      expect(await post('/link', { ...link, action: 'status' })).toEqual({ state: 'conflict' });
      expect((await f.post(root + '/link', { ...link, action: 'remove' })).statusCode).toBe(409);
      // Remove the original entry from the discovery path; the independent imported version still works.
      const picked = await post('/project');
      const projectLink = { ...link, projectId: picked.id };
      await rm(source, { recursive: true });
      // A repository scope needs a repository marker to be discovered by Codex.
      await mkdir(join(f.project, '.git'));
      expect(await post('/link', { ...projectLink, action: 'install' })).toEqual({
        state: 'installed'
      });
      const exported = join(f.project, '.agents', 'skills', 'shared-example');
      expect((await lstat(exported)).isSymbolicLink()).toBe(true);
      expect(await readFile(join(exported, 'references', 'sample.txt'), 'utf8')).toBe('second');
      expect(
        (await post('/scan', { framework: 'codex', projectId: picked.id })).find(
          (r: { name: string }) => r.name === 'shared-example'
        )
      ).toMatchObject({ state: 'exported' });
      const target = await realpath(exported);
      expect(await post('/link', { ...projectLink, action: 'remove' })).toEqual({
        state: 'available'
      });
      await expect(lstat(exported)).rejects.toMatchObject({ code: 'ENOENT' });
      expect(await readFile(join(target, 'SKILL.md'), 'utf8')).toBe(manifest);
    } finally {
      await f.close();
    }
  },
  120000
);

it('imports a standalone skill through the plugin ledger and unlinks only an owned historical export', async () => {
  const f = await fixture();
  try {
    const path = '/api/v1/standard-plugins/imports';
    const files = (body: string) => [
      {
        path: 'SKILL.md',
        contentBase64: Buffer.from(
          '---\nname: plain-notes\ndescription: Read notes\n---\n' + body
        ).toString('base64')
      }
    ];
    const firstResponse = await f.post(path, {
      format: 'skill',
      idempotencyKey: newEntityId(),
      files: files('one')
    });
    expect(firstResponse.statusCode, firstResponse.body).toBe(200);
    const first = firstResponse.json().revision;
    expect(first.components).toEqual([
      expect.objectContaining({ kind: 'agent-skill', id: 'skill:plain-notes' })
    ]);
    const docPath = `/api/v1/standard-plugins/packages/${first.packageId}/skill-document`;
    const doc = await f.get(docPath + '?component=skill:plain-notes');
    expect(doc.statusCode, doc.body).toBe(200);
    expect(doc.json().content).toContain('Read notes');
    expect((await f.get(docPath + '?component=plugin.json')).statusCode).toBe(404);
    const request = { format: 'skill', idempotencyKey: newEntityId(), files: files('two') };
    const conflict = await f.post(path, request);
    expect(conflict.statusCode).toBe(409);
    expect(conflict.json().error.expectedHeadDigest).toBe(first.digest);
    const update = await f.post(path, { ...request, expectedHeadDigest: first.digest });
    expect(update.statusCode, update.body).toBe(200);
    expect(update.json().revision.packageKey).toBe(first.packageKey);
    expect(update.json().revision.packageId).not.toBe(first.packageId);

    const prefix = '/api/v1/standard-plugins/frameworks/previous-links';
    const directory = join(f.home, '.agents', 'skills');
    await mkdir(directory, { recursive: true });
    const source = join(f.home, 'old-plain-notes');
    await mkdir(source);
    const link = join(directory, 'plain-notes');
    await symlink(source, link, 'dir');
    await f.database.query(
      'INSERT INTO framework_skill_links(owner,framework,destination,target,app,version) VALUES(?,?,?,?,?,?)',
      [f.owner.ownerId, 'codex', link, source, newEntityId(), newEntityId()]
    );
    const requestLinks = { framework: 'codex' };
    const old = (await f.post(prefix, requestLinks)).json();
    expect(old).toEqual([{ key: expect.any(String), name: 'plain-notes' }]);
    const pluginLink = (action: string) =>
      f.post('/api/v1/standard-plugins/frameworks/link', {
        framework: 'codex',
        component: 'skill:plain-notes',
        packageId: first.packageId,
        action
      });
    expect((await pluginLink('status')).json()).toEqual({ state: 'previous' });
    expect((await pluginLink('install')).statusCode).toBe(409);
    await unlink(link);
    await symlink(directory, link, 'dir');
    const remove = () => f.post(prefix + '/remove', { ...requestLinks, key: old[0].key });
    expect((await remove()).statusCode).toBe(409);
    expect((await lstat(link)).isSymbolicLink()).toBe(true);
    await unlink(link);
    await symlink(source, link, 'dir');
    expect((await pluginLink('remove')).statusCode).toBe(200);
    expect((await f.post(prefix, requestLinks)).json()).toEqual([]);
    await expect(lstat(link)).rejects.toMatchObject({ code: 'ENOENT' });
    expect((await lstat(source)).isDirectory()).toBe(true);
  } finally {
    await f.close();
  }
}, 120000);
it('serves only approved plugin tools to MCP clients, preserves the endpoint across restart and enforces revocation', async () => {
  const f = await fixture();
  let client: Client | undefined;
  try {
    const rows = (await f.get('/api/v1/standard-plugins/installations')).json();
    const plugin = rows.find(
      (r: { revision: { packageKey: string } }) => r.revision.packageKey === '@keeco/bundle-todos'
    );
    const path = '/api/v1/plugin-mcp/installations/' + plugin.installation.id;
    const key = plugin.revision.packageKey;
    const title = 'Isolated shared todo';
    const todo = await f.post('/api/v1/personal-todos', { title, commandKey: 'mcp-example' });
    expect(todo.statusCode, todo.body).toBe(200);
    const create = await f.post(path, { key, client: 'Codex', tools: ['todos_read'] });
    expect(create.statusCode, create.body).toBe(200);
    const { id, url, token } = create.json();
    expect((await fetch(url)).status).toBe(401);
    expect(
      (
        await fetch(url, {
          headers: { authorization: 'Bearer ' + token, origin: 'http://untrusted.example' }
        })
      ).status
    ).toBe(403);
    const connect = async () => {
      client = new Client({ name: 'isolated-test', version: '1' });
      await client.connect(
        new StreamableHTTPClientTransport(new URL(url), {
          requestInit: { headers: { authorization: 'Bearer ' + token } }
        })
      );
      return client;
    };
    let connected = await connect();
    expect((await connected.listTools()).tools.map((t) => t.name)).toEqual(['todos_read']);
    const unlisted = await connected
      .callTool({ name: 'todos_get', arguments: { id: todo.json().todo.id } })
      .catch(() => ({ isError: true }));
    expect(unlisted.isError).toBe(true);
    const answer = await connected.callTool({ name: 'todos_read', arguments: {} });
    expect(answer.isError, JSON.stringify(answer.content)).toBeFalsy();
    expect(JSON.stringify(answer.content)).toContain(title);
    await connected.close();
    await f.restart();
    const view = await f.get(path + '?key=' + encodeURIComponent(key));
    expect(view.json().clients).toContainEqual({
      id,
      url,
      client: 'Codex',
      active: true,
      tools: ['todos_read']
    });
    expect(view.body).not.toContain(token);
    connected = await connect();
    expect(
      JSON.stringify((await connected.callTool({ name: 'todos_read', arguments: {} })).content)
    ).toContain(title);
    if (codex) await verifyCodexClient(codex, f.home, url, token, title);
    const pluginPath = '/api/v1/standard-plugins/installations/' + plugin.installation.id;
    const snapshot = (await f.get(pluginPath)).json().installation;
    const disabled = await f.post(pluginPath + '/disable', {
      expectedControlVersion: snapshot.controlVersion
    });
    expect(disabled.statusCode, disabled.body).toBe(200);
    expect((await fetch(url, { headers: { authorization: 'Bearer ' + token } })).status).toBe(403);
    expect((await f.post('/api/v1/plugin-mcp/clients/' + id + '/revoke', {})).statusCode).toBe(200);
    expect((await fetch(url, { headers: { authorization: 'Bearer ' + token } })).status).toBe(401);
  } finally {
    await client?.close();
    await f.close();
  }
}, 120000);

it('restricts a notification write grant to the read receipt and immediately revokes it', async () => {
  const f = await fixture();
  const client = new Client({ name: 'notification-test', version: '1' });
  try {
    const key = '@keeco/bundle-notifications';
    const rows = (await f.get('/api/v1/standard-plugins/installations')).json();
    const plugin = rows.find(
      (row: { revision: { packageKey: string } }) => row.revision.packageKey === key
    );
    const note = await f.seedNotification('Private title');
    const create = await f.post('/api/v1/plugin-mcp/installations/' + plugin.installation.id, {
      key,
      client: 'Local agent',
      tools: ['notifications_mark_read']
    });
    expect(create.statusCode, create.body).toBe(200);
    const { url, id, token } = create.json();
    await client.connect(
      new StreamableHTTPClientTransport(new URL(url), {
        requestInit: { headers: { authorization: 'Bearer ' + token } }
      })
    );
    expect((await client.listTools()).tools.map((t) => t.name)).toEqual([
      'notifications_mark_read'
    ]);
    const answer = await client.callTool({
      name: 'notifications_mark_read',
      arguments: { id: note.id }
    });
    expect(answer.isError, JSON.stringify(answer.content)).toBeFalsy();
    expect(JSON.stringify(answer.content)).toContain(note.id);
    expect(JSON.stringify(answer.content)).not.toContain(note.title);
    expect(
      (await f.get('/api/v1/notifications'))
        .json()
        .data.find((r: { id: string }) => r.id === note.id).readAt
    ).toBeTruthy();
    expect((await f.post('/api/v1/plugin-mcp/clients/' + id + '/revoke', {})).statusCode).toBe(200);
    expect((await fetch(url, { headers: { authorization: 'Bearer ' + token } })).status).toBe(401);
  } finally {
    await client.close();
    await f.close();
  }
}, 60000);

async function verifyCodexClient(
  executable: string,
  home: string,
  url: string,
  token: string,
  title: string
) {
  const profile = join(home, '.codex');
  const env = { PATH: process.env.PATH, HOME: home, CODEX_HOME: profile, KEECO_TEST_MCP: token };
  await promisify(execFile)(
    executable,
    ['mcp', 'add', 'keeco_test', '--url', url, '--bearer-token-env-var', 'KEECO_TEST_MCP'],
    { env, cwd: home }
  );
  const rpc = new AgentRpc({
    command: executable,
    args: ['app-server', '--listen', 'stdio://'],
    cwd: home,
    env
  });
  try {
    await rpc.request('initialize', {
      clientInfo: { name: 'keeco-test', version: '1' },
      capabilities: { experimentalApi: true }
    });
    rpc.notify('initialized');
    const result = await rpc.request('thread/start', {
      cwd: home,
      ephemeral: true,
      approvalPolicy: 'never',
      sandbox: 'read-only'
    });
    const threadId = (result.thread as { id: string }).id;
    await expect
      .poll(
        async () =>
          JSON.stringify(
            (
              await rpc.request('mcpServerStatus/list', {
                threadId,
                serverName: 'keeco_test',
                detail: 'toolsAndAuthOnly'
              })
            ).data
          ),
        { timeout: 20000 }
      )
      .toContain('todos_read');
    const call = await rpc.request('mcpServer/tool/call', {
      threadId,
      server: 'keeco_test',
      tool: 'todos_read',
      arguments: {}
    });
    expect(JSON.stringify(call)).toContain(title);
  } finally {
    await rpc.close();
  }
}
