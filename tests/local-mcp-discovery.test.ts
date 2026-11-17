import { newEntityId } from '@keeco/ids';
import { SqliteDatabase } from '@keeco/storage';
import { openFrameworkMcpRegistry } from '../apps/api/src/framework-mcp-registry.js';
import { chmod, mkdtemp, mkdir, writeFile, rm, symlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createServer } from 'node:http';
import { expect, it } from 'vitest';
import {
  detectMcpClientInstallations,
  frameworkMcpConnections,
  readFrameworkMcpSnapshot,
  localListeningUrls,
  localMcpListenerScan
} from '../apps/api/src/local-mcp-discovery.js';
import { loopbackPeer } from './fixtures/mcp-installed/helpers.js';

it('identifies a listening MCP peer by handshake, ignores ordinary HTTP and caches the scan', async () => {
  const peer = await loopbackPeer();
  const decoy = createServer((_r, s) => s.end('ok'));
  try {
    await new Promise<void>((resolve) => decoy.listen(0, '127.0.0.1', resolve));
    const addr = decoy.address();
    if (!addr || typeof addr === 'string') throw Error('missing_address');
    const urls = await localListeningUrls();
    expect(urls.map((s) => s.url)).toContain(peer.url);
    const scan = localMcpListenerScan(async () =>
      urls.filter((u) => [peer.url, 'http://127.0.0.1:' + addr.port + '/mcp'].includes(u.url))
    );
    const [first, second] = await Promise.all([scan(), scan()]);
    expect(first).toEqual({
      listeners: [expect.objectContaining({ url: peer.url, name: expect.any(String) })],
      scanFailed: false
    });
    expect(second).toEqual(first);
    expect(peer.calls).toHaveLength(0);
  } finally {
    await peer.close();
    decoy.closeAllConnections();
    await new Promise<void>((done) => decoy.close(() => done()));
  }
});
it('matches installed agent inventory and executables without treating MCP profiles as installations', async () => {
  const home = await mkdtemp(join(tmpdir(), 'mcp-client-installations-'));
  try {
    const bin = join(home, 'bin');
    await mkdir(bin);
    await mkdir(join(home, '.qwen'));
    await writeFile(join(home, '.qwen', 'settings.json'), '{invalid');
    const cli = join(bin, process.platform === 'win32' ? 'gemini.cmd' : 'gemini');
    await writeFile(cli, 'must never be executed');
    await chmod(cli, 0o755);
    const found = await detectMcpClientInstallations(
      [
        { provider: 'kimi-work', installed: true },
        { provider: 'hermes-agent', installed: false }
      ],
      home,
      bin
    );
    expect(found).toMatchObject({
      'kimi-work': true,
      'gemini-cli': true,
      'qwen-code': false,
      'hermes-agent': false
    });
  } finally {
    await rm(home, { recursive: true, force: true });
  }
});

it('reads only selected user configurations and never expands stdio, credentials or symlink targets', async () => {
  const home = await mkdtemp(join(tmpdir(), 'registry-profiles-'));
  try {
    const code = join(home, '.codex');
    await mkdir(join(home, '.cursor'));
    await writeFile(
      join(home, '.cursor/mcp.json'),
      JSON.stringify({
        mcpServers: {
          local: { command: 'not-executed', args: ['secret'], env: { KEY: 'secret' } },
          remote: { url: 'https://user:secret@site.test/token?q=secret', disabled: true }
        }
      })
    );
    const result = await frameworkMcpConnections(home, code, 'cursor');
    expect(result.peers).toEqual([
      { name: 'local', framework: 'cursor', enabled: true, transport: 'stdio' },
      {
        name: 'remote',
        framework: 'cursor',
        enabled: false,
        transport: 'http',
        origin: 'https://site.test'
      }
    ]);
    expect((await frameworkMcpConnections(home, code, 'claude-code')).found).toBe(false);
    await symlink(join(home, '.cursor/mcp.json'), join(home, '.claude.json'));
    await expect(frameworkMcpConnections(home, code, 'claude-code')).rejects.toHaveProperty(
      'statusCode',
      422
    );
  } finally {
    await rm(home, { recursive: true, force: true });
  }
});

it('reads layered OpenCode JSONC and distinguishes streaming HTTP and SSE in CLI settings', async () => {
  const home = await mkdtemp(join(tmpdir(), 'registry-formats-'));
  try {
    const openCode = join(home, '.config/opencode');
    await mkdir(openCode, { recursive: true });
    await writeFile(
      join(openCode, 'opencode.json'),
      JSON.stringify({
        mcp: {
          local: { type: 'local', command: ['ignored', 'private-arg'], enabled: true },
          remote: { type: 'remote', url: 'https://host.example/path?token=private-token' }
        }
      })
    );
    await writeFile(
      join(openCode, 'opencode.jsonc'),
      '{ // user override\n"mcp":{"local":{"enabled":false},},}'
    );
    const scan = await frameworkMcpConnections(home, home, 'opencode');
    expect(scan.peers).toEqual([
      { framework: 'opencode', name: 'local', transport: 'stdio', enabled: false },
      {
        framework: 'opencode',
        name: 'remote',
        transport: 'http',
        enabled: true,
        origin: 'https://host.example'
      }
    ]);
    for (const [framework, folder] of [
      ['gemini-cli', '.gemini'],
      ['qwen-code', '.qwen']
    ] as const) {
      await mkdir(join(home, folder));
      await writeFile(
        join(home, folder, 'settings.json'),
        JSON.stringify({
          mcpServers: {
            stream: {
              httpUrl: 'https://stream.example/mcp',
              headers: { Authorization: 'private-token' }
            },
            legacy: { url: 'https://sse.example/events' }
          }
        })
      );
      const peers = (await frameworkMcpConnections(home, home, framework)).peers;
      expect(peers).toEqual([
        {
          framework,
          name: 'stream',
          transport: 'http',
          enabled: true,
          origin: 'https://stream.example'
        },
        {
          framework,
          name: 'legacy',
          transport: 'sse',
          enabled: true,
          origin: 'https://sse.example'
        }
      ]);
    }
  } finally {
    await rm(home, { recursive: true, force: true });
  }
});

it('syncs owner-scoped source records, preserving IDs on retry and registering only eligible connections', async () => {
  const home = await mkdtemp(join(tmpdir(), 'mcp-source-registry-'));
  const database = await SqliteDatabase.open(join(home, 'sources.sqlite'));
  try {
    await mkdir(join(home, '.cursor'));
    await writeFile(
      join(home, '.cursor/mcp.json'),
      JSON.stringify({
        mcpServers: {
          approved: { command: '/approved/tool', args: ['serve'], env: { KEY: 'private-value' } },
          changedArgs: { command: '/approved/tool', args: ['other'] },
          stopped: { command: '/approved/tool', args: ['serve'], disabled: true },
          privateUrl: { url: 'https://example.test/mcp?token=private-value' }
        }
      })
    );
    const snapshot = await readFrameworkMcpSnapshot(home, join(home, '.codex'), 'cursor', [
      { id: 'tool', entry: '/approved/tool', args: ['serve'] }
    ]);
    expect([...snapshot.registrations.keys()]).toEqual(['approved']);
    expect(JSON.stringify([...snapshot.registrations.values()])).not.toContain('private-value');
    const registry = await openFrameworkMcpRegistry(database);
    const owner = newEntityId(),
      installationId = newEntityId();
    const rows = snapshot.peers.map((peer) =>
      peer.name === 'approved' ? { ...peer, installationId } : peer
    );
    await registry.replace(owner, 'cursor', rows);
    const first = await registry.list(owner);
    expect(first).toHaveLength(4);
    expect(await registry.list(newEntityId())).toEqual([]);
    await registry.replace(owner, 'cursor', rows);
    expect(await registry.list(owner)).toEqual(first);
    const kept = first.find((row) => row.name === 'approved')!;
    await registry.replace(
      owner,
      'cursor',
      rows.filter((row) => row.name === 'approved')
    );
    expect(await registry.list(owner)).toEqual([kept]);
    expect(JSON.stringify(first)).not.toContain('private-value');
  } finally {
    await database.close();
    await rm(home, { recursive: true, force: true });
  }
});
