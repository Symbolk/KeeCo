import { createHash, randomBytes } from 'node:crypto';
import { mkdtemp, mkdir, rm, writeFile, symlink, link } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { newEntityId } from '@keeco/ids';
import { configSchema } from '@keeco/config';
import type { PeerConnectionsStatus, PeerGrantView, PeerTransferView } from '@keeco/contracts';
import { startPersonalLocal, type PersonalLocalRuntime } from '../apps/api/src/local-entry.js';

let root: string, a: Host, b: Host, pairingId: string, grant: PeerGrantView;
type Host = Awaited<ReturnType<typeof host>>;
const all: { close(): Promise<void> }[] = [];
async function host(label: string) {
  const directory = join(root, label);
  await mkdir(join(directory, 'project', 'shared'), { recursive: true });
  const key = randomBytes(32);
  let runtime: PersonalLocalRuntime;
  const config = configSchema.parse({
    identity: {
      mode: 'local-default',
      localOrigin: 'http://127.0.0.1',
      cookieName: 'isolated_peer_files_' + label
    },
    personal: { dataRoot: join(directory, 'data') },
    artifacts: { directory: join(directory, 'attachments') },
    logging: { level: 'silent' }
  });
  const options = {
    admissionRuns: true,
    hostKey: {
      id: label,
      state: async () => 'available' as const,
      current: async () => ({ keyId: label, key }),
      historical: async () => null,
      close: async () => {},
      chooseProjectDirectory: async () => join(directory, 'project')
    },
    peerNetwork: {
      addresses: () => [
        {
          interfaceName: 'isolated-loopback',
          address: '127.0.0.1',
          family: 'IPv4' as const,
          cidr: '127.0.0.1/8',
          internal: false,
          discoveryAvailable: true
        }
      ]
    },
    peerAdvertisement: { start: async () => ({ close: async () => {} }) }
  };
  runtime = await startPersonalLocal(config, options);
  const boot = await runtime.owners.bootstrap({
    ip: '127.0.0.1',
    userAgent: 'isolated-peer-files'
  });
  const token = boot.token,
    accountId = boot.owner.ownerId;
  const headers = {
    host: '127.0.0.1',
    origin: 'http://127.0.0.1',
    cookie: `isolated_peer_files_${label}=${token}`
  };
  const post = (url: string, payload: object = {}) =>
    runtime.app.inject({ method: 'POST', url, payload, headers });
  const command = async <T>(action: string, payload: object = {}): Promise<T> => {
    const r = await post('/api/v1/connectors/devices/lan/' + action, payload);
    expect(r.statusCode, r.body).toBe(200);
    return r.json();
  };
  await command('configure', {
    label,
    interfaceName: 'isolated-loopback',
    address: '127.0.0.1',
    port: 0,
    enabled: true
  });
  const chosen = await post('/api/v1/projects/local-folder/choose');
  expect(chosen.statusCode, chosen.body).toBe(200);
  const created = await post('/api/v1/projects/local-folder/create', {
    name: label,
    selectionToken: chosen.json().selection.token,
    commandKey: 'project'
  });
  expect(created.statusCode, created.body).toBe(200);
  const owner = boot.owner;
  const fixtureSessionId = newEntityId();
  // Transport/component fixture only. Native-run admission is covered separately below.
  const execute = async <T>(action: string, input: object = {}): Promise<T> =>
    runtime.runtime.context.peerFiles.service.execute(
      {
        actor: { ownerId: accountId, tenantId: boot.owner.tenantId, userId: owner.userId },
        sessionId: fixtureSessionId,
        requestKey: 'component-fixture',
        signal: new AbortController().signal,
        assert: async () => {}
      },
      action,
      input
    ) as Promise<T>;
  const h = {
    directory,
    owner,
    accountId,
    headers,
    token,
    projectId: created.json().project.id as string,
    command,
    execute,
    post,
    get runtime() {
      return runtime;
    },
    get service() {
      return runtime.runtime.context.peerConnections.service;
    },
    status: () => command<PeerConnectionsStatus>('status'),
    async restart() {
      await runtime.close();
      runtime = await startPersonalLocal(config, options);
    },
    async close() {
      await runtime.close();
    }
  };
  all.push(h);
  return h;
}
async function rows() {
  return b.execute<PeerTransferView[]>('transfer-list');
}
async function terminal(id: string) {
  await expect
    .poll(async () => (await rows()).find((r) => r.id === id)?.state, { timeout: 20000 })
    .toBe('committed');
  return (await rows()).find((r) => r.id === id)!;
}
async function grantFiles(prefix = 'shared') {
  return a.command<PeerGrantView>('grant', {
    pairingId,
    resourceId: (await a.status()).device!.deviceId,
    action: 'project.files.read',
    scope: { projectId: a.projectId, pathPrefix: prefix },
    purpose: 'shared',
    ttlSeconds: 3600
  });
}
beforeAll(async () => {
  root = await mkdtemp(join(tmpdir(), 'keeco-peer-files-'));
  a = await host('a');
  b = await host('b');
  const invitation = await a.command<{ code: string }>('invite');
  const joined = await b.command<{ pairingId: string }>('join', { code: invitation.code });
  pairingId = joined.pairingId;
  await a.command('decide', { pairingId, approve: true });
  await b.command('sync', { pairingId });
  await writeFile(join(a.directory, 'project', 'shared', 'hello.txt'), 'approved version\n');
  await writeFile(join(a.directory, 'project', 'private.txt'), 'private');
  await writeFile(join(a.directory, 'project', 'AGENTS.md'), 'private parent instructions');
}, 60000);
afterAll(async () => {
  for (const h of all.reverse()) await h.close();
  if (root) await rm(root, { recursive: true, force: true });
});

it('pairs independent accounts and requires a scoped file grant, rejecting fabricated and escaping scopes', async () => {
  expect(a.accountId).not.toBe(b.accountId);
  expect(await b.execute('files-grants', { pairingId })).toEqual([]);
  const bad = await a.post('/api/v1/connectors/devices/lan/grant', {
    pairingId,
    resourceId: (await a.status()).device!.deviceId,
    action: 'project.files.read',
    scope: { projectId: b.projectId, pathPrefix: 'shared' },
    purpose: 'bad',
    ttlSeconds: 3600
  });
  expect(bad.statusCode).not.toBe(200);
  grant = await grantFiles();
  const list = await b.execute<{ entries: { name: string }[] }>('files-list', {
    pairingId,
    grantId: grant.id,
    prefix: 'shared'
  });
  expect(list.entries.map((e) => e.name)).toEqual(['hello.txt']);
  for (const prefix of ['', '../shared', 'shared/../../', 'shared-extra'])
    await expect(
      b.execute('files-list', { pairingId, grantId: grant.id, prefix })
    ).rejects.toBeTruthy();
});
it('transfers verified material into the original artifact owner, keeps one receipt and keeps the session copy outside the personal file route', async () => {
  const input = { pairingId, grantId: grant.id, path: 'shared/hello.txt', requestKey: 'first' };
  const received = await b.execute<PeerTransferView>('files-receive', input);
  const done = await terminal(received.id);
  const again = await b.execute<PeerTransferView>('files-receive', input);
  expect(again.id).toBe(done.id);
  expect(again.artifactId).toBe(done.artifactId);
  const materialUrl = `/api/v1/artifacts/${done.artifactId}/content`;
  expect((await b.runtime.app.inject({ url: materialUrl, headers: b.headers })).statusCode).toBe(
    404
  );
  expect(await b.runtime.materials.receipt(b.owner.tenantId, done.id)).toMatchObject({
    artifactId: done.artifactId,
    digest: 'sha256:' + createHash('sha256').update('approved version\n').digest('hex'),
    recipients: [b.owner.ownerId],
    disposition: 'fixed-copy',
    status: 'available'
  });
});
it('serves authenticated fixed-version Range for an explicitly imported personal file', async () => {
  const imported = await b.runtime.app.inject({
    method: 'POST',
    url: '/api/v1/artifacts',
    headers: {
      ...b.headers,
      'content-type': 'application/octet-stream',
      'x-artifact-name': 'hello.txt'
    },
    payload: Buffer.from('approved version\n')
  });
  expect(imported.statusCode, imported.body).toBe(201);
  const url = `/api/v1/artifacts/${imported.json().artifactId}/content`;
  const full = await b.runtime.app.inject({ url, headers: b.headers });
  expect(full.statusCode, full.body).toBe(200);
  expect(full.body).toBe('approved version\n');
  for (const range of ['bytes=3-7', 'Bytes=3-7']) {
    const part = await b.runtime.app.inject({
      url,
      headers: { ...b.headers, range, 'if-range': full.headers.etag as string }
    });
    expect(part.statusCode, range).toBe(206);
    expect(part.headers['content-range']).toBe('bytes 3-7/17');
    expect(part.body).toBe('roved');
  }
  expect(
    (await b.runtime.app.inject({ url, headers: { ...b.headers, range: 'bytes=999-' } })).statusCode
  ).toBe(416);
  expect(
    (await b.runtime.app.inject({ url, headers: { ...b.headers, range: 'bytes=-0' } })).statusCode
  ).toBe(416);
  expect((await b.runtime.app.inject({ url, headers: { host: '127.0.0.1' } })).statusCode).toBe(
    401
  );
  expect(
    (
      await b.runtime.app.inject({
        url,
        headers: { ...b.headers, range: 'bytes=3-7', 'if-range': '"different"' }
      })
    ).statusCode
  ).toBe(200);
});
it('refuses symlink, hardlink, private sibling and parent-instruction traversal', async () => {
  await symlink('../private.txt', join(a.directory, 'project', 'shared', 'symbol.txt'));
  await link(
    join(a.directory, 'project', 'private.txt'),
    join(a.directory, 'project', 'shared', 'hard.txt')
  );
  for (const path of [
    'shared/symbol.txt',
    'shared/hard.txt',
    'private.txt',
    'shared/../AGENTS.md'
  ]) {
    await expect(
      b.execute('files-receive', {
        pairingId,
        grantId: grant.id,
        path,
        requestKey: 'deny-' + path
      })
    ).rejects.toBeTruthy();
  }
});
it('resumes only missing durable blocks after both apps restart and never mixes a changed source version', async () => {
  const bytes = randomBytes(8 * 1048576);
  await writeFile(join(a.directory, 'project', 'shared', 'large.bin'), bytes);
  const call = b.service.call.bind(b.service);
  let chunks = 0;
  b.service.call = async (...args: Parameters<typeof call>) => {
    if (args[1] === '/v1/files/chunk' && ++chunks === 4)
      throw new Error('isolated connection loss');
    return call(...args);
  };
  const r = await b.execute<PeerTransferView>('files-receive', {
    pairingId,
    grantId: grant.id,
    path: 'shared/large.bin',
    requestKey: 'resume'
  });
  await expect.poll(async () => (await rows()).find((x) => x.id === r.id)?.state).toBe('paused');
  expect((await rows()).find((x) => x.id === r.id)?.receivedBytes).toBe(3 * 262144);
  await writeFile(join(a.directory, 'project', 'shared', 'large.bin'), randomBytes(bytes.length));
  await b.restart();
  await a.restart();
  const resumed: number[] = [];
  const restored = b.service.call.bind(b.service);
  b.service.call = async (...args: Parameters<typeof restored>) => {
    if (args[1] === '/v1/files/chunk') resumed.push((args[2] as { index: number }).index);
    return restored(...args);
  };
  await b.execute('transfer-resume', { transferId: r.id });
  const done = await terminal(r.id);
  expect(resumed[0]).toBe(3);
  expect(resumed).toHaveLength(29);
  expect(await b.runtime.materials.receipt(b.owner.tenantId, r.id)).toMatchObject({
    artifactId: done.artifactId,
    digest: 'sha256:' + createHash('sha256').update(bytes).digest('hex'),
    sizeBytes: bytes.length
  });
  expect((await a.status()).device).not.toBeNull();
  expect(a.accountId).not.toBe(b.accountId);
}, 60000);
it('rejects subsequent chunks and resume after revocation while preserving already received copies', async () => {
  const call = b.service.call.bind(b.service);
  let chunks = 0;
  b.service.call = async (...args: Parameters<typeof call>) => {
    if (args[1] === '/v1/files/chunk' && ++chunks === 2)
      await a.command('revoke-grant', { pairingId, grantId: grant.id });
    return call(...args);
  };
  const r = await b.execute<PeerTransferView>('files-receive', {
    pairingId,
    grantId: grant.id,
    path: 'shared/large.bin',
    requestKey: 'revoke'
  });
  await expect
    .poll(async () => (await rows()).find((x) => x.id === r.id)?.state, { timeout: 10000 })
    .toBe('paused');
  expect((await rows()).find((x) => x.id === r.id)?.receivedBytes).toBe(262144);
  await b.execute('transfer-resume', { transferId: r.id });
  await expect
    .poll(async () => (await rows()).find((x) => x.id === r.id)?.error)
    .toBe('peer_grant_unavailable');
  await b.execute('transfer-abort', { transferId: r.id });
  expect((await rows()).find((x) => x.id === r.id)?.state).toBe('aborted');
  const prior = (await rows()).find((x) => x.state === 'committed')!;
  expect(await b.runtime.materials.receipt(b.owner.tenantId, prior.id)).toMatchObject({
    artifactId: prior.artifactId,
    status: 'available',
    recipients: [b.owner.ownerId]
  });
});
it('checks execution authority between blocks and does not publish a cancelled call', async () => {
  const active = await grantFiles();
  const owner = await b.runtime.owners.ensure();
  const controller = new AbortController();
  let authorized = true,
    chunks = 0;
  const call = b.service.call.bind(b.service);
  b.service.call = async (...args: Parameters<typeof call>) => {
    const result = await call(...args);
    if (args[1] === '/v1/files/chunk' && ++chunks === 1) authorized = false;
    return result;
  };
  const execution = {
    actor: { ownerId: b.accountId, tenantId: owner.tenantId, userId: owner.userId },
    sessionId: newEntityId(),
    requestKey: 'cancelled',
    signal: controller.signal,
    assert: async () => {
      if (!authorized) throw new Error('capability_permission_denied');
    }
  };
  try {
    await expect(
      b.runtime.runtime.context.peerFiles.service.execute(execution, 'files-receive', {
        pairingId,
        grantId: active.id,
        path: 'shared/large.bin',
        requestKey: 'live-authorization'
      })
    ).rejects.toThrow('capability_permission_denied');
    expect(chunks).toBe(1);
    authorized = true;
    const records = (await b.runtime.runtime.context.peerFiles.service.execute(
      execution,
      'transfer-list',
      {}
    )) as PeerTransferView[];
    expect(records).toHaveLength(1);
    expect(records[0]).toMatchObject({ state: 'paused', artifactId: null, receivedBytes: 0 });
  } finally {
    b.service.call = call;
    await a.command('revoke-grant', { pairingId, grantId: active.id });
  }
});
it('keeps control traffic responsive with two occupied data slots and preserves the P1 capability response', async () => {
  grant = await grantFiles();
  const pair = await b.service.trust.owned(b.token, pairingId);
  const credential = (await b.service.call(pair, '/v1/credentials', {
    version: 1,
    pairingId,
    grantId: grant.id
  })) as { token: string };
  const files = a.runtime.runtime.context.workspaceFiles;
  const read = files.readBytes.bind(files);
  let entered = 0;
  let release!: () => void;
  const gate = new Promise<void>((done) => {
    release = done;
  });
  files.readBytes = async (...args: Parameters<typeof read>) => {
    entered++;
    await gate;
    return read(...args);
  };
  const body = {
    version: 1,
    pairingId,
    grantId: grant.id,
    resourceId: (await a.status()).device!.deviceId,
    path: 'shared/hello.txt'
  };
  const first = b.service.call(
    pair,
    '/v1/files/snapshot',
    { ...body, requestKey: 'capacity-first' },
    credential.token
  );
  const second = b.service.call(
    pair,
    '/v1/files/snapshot',
    { ...body, requestKey: 'capacity-second' },
    credential.token
  );
  // Attach rejection handlers before assertion failures release the held work.
  const settled = Promise.allSettled([first, second]);
  try {
    await expect.poll(() => entered).toBe(2);
    await expect(
      b.service.call(
        pair,
        '/v1/files/snapshot',
        { ...body, requestKey: 'capacity-third' },
        credential.token
      )
    ).rejects.toMatchObject({ code: 'peer_rate_limited' });
    expect(await b.service.call(pair, '/v1/hello', { version: 1 })).toMatchObject({
      capabilities: ['device.status.read']
    });
    const negotiated = await b.service.call(pair, '/v1/hello', {
      version: 1,
      capabilities: ['resource.sync', 'resource.handoff', 'task.continuation', 'resource.sync']
    });
    expect(negotiated).toMatchObject({
      capabilities: ['device.status.read', 'resource.sync', 'resource.handoff', 'task.continuation']
    });
    expect(await b.service.call(pair, '/v1/grants', { version: 1, pairingId })).toEqual([]);
  } finally {
    release();
    files.readBytes = read;
  }
  expect((await settled).every((r) => r.status === 'fulfilled')).toBe(true);
});

it('does not expose agent data-plane operations as human management routes', async () => {
  for (const action of [
    'files-grants',
    'files-list',
    'files-receive',
    'transfer-list',
    'transfer-resume',
    'transfer-abort'
  ]) {
    const response = await b.post('/api/v1/connectors/devices/lan/' + action, {});
    expect(response.statusCode).not.toBe(200);
  }
  await expect(b.service.command(b.token, 'files-receive', {})).rejects.toMatchObject({
    code: 'peer_operation_unavailable'
  });
});
