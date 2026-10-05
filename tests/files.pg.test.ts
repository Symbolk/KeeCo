import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import Fastify, { type FastifyInstance } from 'fastify';
import type { Pool } from 'pg';
import { loadConfig } from '@keeco/config';
import { createPool, migrate } from '@keeco/storage';
import { PgFileCatalog, registerFileRoutes } from '../apps/api/src/files.js';
const configPath = resolve('.local/test-database.yaml');
const actor = { tenantId: 'tenant-a', userId: 'user-a' };
const suite = existsSync(configPath) ? describe : describe.skip;
suite('independent file catalog over existing document and attachment identities', () => {
  let pool: Pool;
  let server: FastifyInstance;
  const schema = `files_test_${Date.now()}`;
  beforeAll(async () => {
    const config = await loadConfig(configPath);
    if (!config.database) throw new Error('Test database is not configured');
    pool = createPool({ ...config.database, schema }, () => {});
    await migrate(pool, resolve('migrations'), schema);
    for (const [tenant, user, id, name, key] of [
      ['tenant-a', 'user-a', 'bytes-one', 'notes.txt', 'document-host:user-a:attachment-one'],
      ['tenant-a', 'user-b', 'bytes-other', 'private.txt', 'document-host:user-b:attachment-other'],
      [
        'tenant-b',
        'user-a',
        'bytes-tenant',
        'secret.txt',
        'document-host:user-a:attachment-tenant'
      ],
      ['tenant-a', 'user-a', 'bundle', 'plugin.zip', 'plugin-bundle:user-a']
    ])
      await pool.query(
        `INSERT INTO artifacts (id,tenant_id,created_by,name,media_type,status,size_bytes,idempotency_key) VALUES ($1,$2,$3,$4,'text/plain','available',5,$5)`,
        [id, tenant, user, name, key]
      );
    for (const version of [1, 2])
      await pool.query(
        `INSERT INTO document_revisions (tenant_id,owner_user_id,document_id,version,content,content_digest,format,source_name) VALUES ($1,$2,'doc-one',$3,$4,$5,'txt','draft.txt')`,
        [actor.tenantId, actor.userId, version, Buffer.from('text'), 'a'.repeat(64)]
      );
    server = Fastify();
    registerFileRoutes(server, {
      catalog: new PgFileCatalog(pool),
      resolveActor: (request) => ({
        tenantId: String(request.headers['x-test-tenant'] || actor.tenantId),
        userId: String(request.headers['x-test-user'] || actor.userId)
      })
    });
    await server.ready();
  }, 60000);
  afterAll(async () => {
    await server?.close();
    if (pool) {
      await pool.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
      await pool.end();
    }
  });
  it('discovers only owned attachments and latest documents, without raw storage keys or internal packages', async () => {
    const response = await server.inject({ method: 'GET', url: '/api/v1/files' });
    expect(response.statusCode).toBe(200);
    const body = response.json();
    expect(body.data.map((entry: { id: string }) => entry.id).sort()).toEqual([
      'attachment-one',
      'doc-one'
    ]);
    expect(body.data.find((entry: { id: string }) => entry.id === 'doc-one').version).toBe(2);
    expect(response.body).not.toContain('blob_key');
    expect(response.body).not.toContain('idempotency_key');
  });
  it('opens an exact owned file without exposing another user or tenant file', async () => {
    const owned = await server.inject({
      method: 'GET',
      url: '/api/v1/files/entry?kind=document&id=doc-one'
    });
    expect(owned.statusCode).toBe(200);
    expect(owned.json()).toMatchObject({
      id: 'doc-one',
      name: 'draft.txt',
      version: 2,
      preview: 'text'
    });
    for (const headers of [{ 'x-test-user': 'user-b' }, { 'x-test-tenant': 'tenant-b' }]) {
      const hidden = await server.inject({
        method: 'GET',
        url: '/api/v1/files/entry?kind=document&id=doc-one',
        headers
      });
      expect(hidden.statusCode).toBe(404);
    }
  });
  it('persists nested directories and moves a source reference without moving its bytes or collaboration metadata', async () => {
    const parent = await server.inject({
      method: 'POST',
      url: '/api/v1/files/folders',
      payload: { name: 'Research' }
    });
    expect(parent.statusCode).toBe(200);
    const parentId = parent.json().id;
    const child = await server.inject({
      method: 'POST',
      url: '/api/v1/files/folders',
      payload: { name: 'Notes', parentId }
    });
    const childId = child.json().id;
    const placed = await server.inject({
      method: 'POST',
      url: '/api/v1/files/placement',
      payload: { kind: 'attachment', id: 'attachment-one', parentId: childId }
    });
    expect(placed.statusCode).toBe(200);
    const reopened = await new PgFileCatalog(pool).list(actor, {
      parentId: childId,
      type: 'all',
      query: '',
      offset: 0
    });
    expect(reopened.ancestors.map((item) => item.name)).toEqual(['Research', 'Notes']);
    expect(reopened.data[0]?.id).toBe('attachment-one');
    const other = await server.inject({
      method: 'GET',
      url: `/api/v1/files?parentId=${childId}`,
      headers: { 'x-test-user': 'user-b' }
    });
    expect(other.statusCode).toBe(404);
    const tenant = await server.inject({
      method: 'GET',
      url: `/api/v1/files?parentId=${childId}`,
      headers: { 'x-test-tenant': 'tenant-b' }
    });
    expect(tenant.statusCode).toBe(404);
    const forged = await server.inject({
      method: 'POST',
      url: '/api/v1/files/placement',
      payload: { kind: 'attachment', id: 'attachment-other', parentId: null }
    });
    expect(forged.statusCode).toBe(404);
  });
  it('rejects invalid names, duplicate folders and unreachable parents', async () => {
    for (const name of ['..', '../escape', 'a/b', 'a\\b', ''])
      expect(
        (await server.inject({ method: 'POST', url: '/api/v1/files/folders', payload: { name } }))
          .statusCode
      ).toBe(400);
    expect(
      (
        await server.inject({
          method: 'POST',
          url: '/api/v1/files/folders',
          payload: { name: 'Research' }
        })
      ).statusCode
    ).toBe(409);
    expect(
      (
        await server.inject({
          method: 'POST',
          url: '/api/v1/files/folders',
          payload: { name: 'Child', parentId: 'missing' }
        })
      ).statusCode
    ).toBe(404);
  });
  it('keeps existing files browsable before the additive directory migration', async () => {
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      await client.query('DROP TABLE file_placements, file_directories');
      const catalog = new PgFileCatalog(client);
      const result = await catalog.list(actor, { type: 'all', query: '', offset: 0 });
      expect(result.directoriesReady).toBe(false);
      expect(result.data.map((file) => file.id).sort()).toEqual(['attachment-one', 'doc-one']);
      await expect(
        catalog.list(actor, { parentId: 'missing', type: 'all', query: '', offset: 0 })
      ).rejects.toThrow('文件夹管理等待服务升级');
    } finally {
      await client.query('ROLLBACK');
      client.release();
    }
  });
  it('pages directories without silently truncating and searches literally', async () => {
    for (let index = 0; index < 101; index++)
      await pool.query(
        'INSERT INTO file_directories (tenant_id,owner_user_id,id,name) VALUES ($1,$2,$3,$4)',
        ['tenant-page', 'user-page', `dir-${index}`, `entry-${index}`]
      );
    const catalog = new PgFileCatalog(pool);
    const who = { tenantId: 'tenant-page', userId: 'user-page' };
    const first = await catalog.list(who, { type: 'all', query: '', offset: 0 });
    const second = await catalog.list(who, { type: 'all', query: '', offset: 100 });
    expect(first.data).toHaveLength(100);
    expect(first.hasMore).toBe(true);
    expect(second.data).toHaveLength(1);
    expect(second.hasMore).toBe(false);
    expect(new Set([...first.data, ...second.data].map((item) => item.id)).size).toBe(101);
    expect((await catalog.list(who, { type: 'all', query: '%', offset: 0 })).data).toHaveLength(0);
  });
});
it('reports unconfigured storage honestly', async () => {
  const server = Fastify();
  registerFileRoutes(server, { catalog: null, resolveActor: () => actor });
  const response = await server.inject({ method: 'GET', url: '/api/v1/files' });
  expect(response.statusCode).toBe(503);
  await server.close();
});
