import { randomBytes } from 'node:crypto';
import { mkdtemp, mkdir, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { expect, it } from 'vitest';
import { configSchema } from '@keeco/config';
import { startPersonalLocal } from '../apps/api/src/local-entry.js';

it('uses the same conditional tree API for real directories and persisted project files, including restart', async () => {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'keeco-tree-api-')));
  const directory = join(root, 'repository');
  await mkdir(directory);
  const key = randomBytes(32);
  const config = configSchema.parse({
    identity: {
      mode: 'local-default',
      localOrigin: 'http://127.0.0.1',
      cookieName: 'isolated_tree_api'
    },
    personal: { dataRoot: join(root, 'data') },
    artifacts: { directory: join(root, 'attachments') },
    logging: { level: 'silent' }
  });
  const options = {
    admissionRuns: true,
    hostKey: {
      id: 'isolated-tree-key',
      state: async () => 'available' as const,
      current: async () => ({ keyId: 'isolated-tree-key', key }),
      historical: async () => null,
      close: async () => {},
      chooseProjectDirectory: async () => directory
    }
  };
  let runtime = await startPersonalLocal(config, options);
  try {
    const bootstrap = await runtime.accounts.localDefault({
      ip: '127.0.0.1',
      userAgent: 'isolated-tree-api'
    });
    const headers = {
      host: '127.0.0.1',
      origin: 'http://127.0.0.1',
      cookie: `isolated_tree_api=${bootstrap.login.token}`
    };
    const post = (url: string, payload: object) =>
      runtime.app.inject({ method: 'POST', url, payload, headers });
    const get = (url: string) => runtime.app.inject({ url, headers });
    const selection = (await post('/api/v1/projects/local-folder/choose', {})).json().selection;
    const local = await post('/api/v1/projects/local-folder/create', {
      name: 'Tree',
      commandKey: 'tree-local',
      selectionToken: selection.token
    });
    expect(local.statusCode, local.body).toBe(200);
    const persisted = await post('/api/v1/projects', {
      name: 'Tree',
      commandKey: 'tree-persisted'
    });
    expect(persisted.statusCode, persisted.body).toBe(200);
    for (const project of [persisted.json().project, local.json().project]) {
      const base = `/api/v1/projects/${project.id}/files`;
      const anonymous = await runtime.app.inject({
        url: base + '/changes',
        headers: { host: '127.0.0.1' }
      });
      expect(anonymous.statusCode).toBe(401);
      const observation = (await get(base + '/changes')).json();
      if (project.id === local.json().project.id) {
        expect(['starting', 'watching']).toContain(observation.state);
        expect(observation.revision).toMatch(/^[0-9a-f]+:\d+$/);
        expect(JSON.stringify(observation)).not.toContain(directory);
      } else expect(observation).toEqual({ state: 'periodic', revision: null });

      const empty = await post(base + '/directories', { path: 'src/empty' });
      expect(empty.statusCode, empty.body).toBe(200);
      expect((await get(base + '?prefix=src/empty')).json().entries).toEqual([]);
      const written = await post(base + '/write', {
        path: 'src/a.ts',
        content: 'original',
        expectedVersion: 0
      });
      expect(written.statusCode, written.body).toBe(200);
      const oldVersion = written.json().file.version;
      const observe = async (path: string) => {
        const response = await get(base + '/node?path=' + encodeURIComponent(path));
        expect(response.statusCode, response.body).toBe(200);
        return response.json().revision as string;
      };
      const observed = await observe('src');
      await post(base + '/directories', { path: 'src/later' });
      expect(
        (
          await post(base + '/move', {
            path: 'src',
            destination: 'lib',
            expectedRevision: observed
          })
        ).statusCode
      ).toBe(409);
      const fresh = await observe('src');
      const moved = await post(base + '/move', {
        path: 'src',
        destination: 'lib',
        expectedRevision: fresh
      });
      expect(moved.statusCode, moved.body).toBe(200);
      expect((await get(base + '/entry?path=lib/a.ts')).json().text).toBe('original');
      expect((await get(base + '?prefix=lib/empty')).json().entries).toEqual([]);
      expect((await get(base + '/entry?path=src/a.ts')).statusCode).toBe(404);
      await post(base + '/write', {
        path: 'src/a.ts',
        content: 'new resource',
        expectedVersion: 0
      });
      expect(
        (
          await post(base + '/write', {
            path: 'src/a.ts',
            content: 'stale edit',
            expectedVersion: oldVersion
          })
        ).statusCode
      ).toBe(409);
      const destination = await observe('lib/a.ts');
      expect(
        (
          await post(base + '/move', {
            path: 'lib/a.ts',
            destination: 'src/a.ts',
            expectedRevision: destination
          })
        ).statusCode
      ).toBe(409);
      expect((await get(base + '/entry?path=src/a.ts')).json().text).toBe('new resource');
      const beforeDelete = await observe('lib');
      await post(base + '/write', { path: 'lib/new.ts', content: 'later', expectedVersion: 0 });
      expect(
        (await post(base + '/remove-node', { path: 'lib', expectedRevision: beforeDelete }))
          .statusCode
      ).toBe(409);
      const deleted = await post(base + '/remove-node', {
        path: 'lib',
        expectedRevision: await observe('lib')
      });
      expect(deleted.statusCode, deleted.body).toBe(200);
      expect(
        (await get(base)).json().entries.map((entry: { name: string }) => entry.name)
      ).not.toContain('lib');
      expect(
        (
          await runtime.app.inject({
            method: 'POST',
            url: base + '/directories',
            payload: { path: 'unauthorized' }
          })
        ).statusCode
      ).toBe(403);
    }
    expect(await readFile(join(directory, 'src/a.ts'), 'utf8')).toBe('new resource');
    await writeFile(join(directory, 'src/.env'), 'private');
    const protectedNode = await get(
      `/api/v1/projects/${local.json().project.id}/files/node?path=src`
    );
    expect(protectedNode.statusCode).toBe(400);
    await runtime.close();
    runtime = await startPersonalLocal(config, options);
    const again = await get(
      `/api/v1/projects/${persisted.json().project.id}/files/entry?path=src/a.ts`
    );
    expect(again.statusCode, again.body).toBe(200);
    expect(again.json().text).toBe('new resource');
  } finally {
    await runtime.close();
    await rm(root, { recursive: true, force: true });
  }
}, 90_000);
