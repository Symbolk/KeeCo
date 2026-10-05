import { randomBytes } from 'node:crypto';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { once } from 'node:events';
import WebSocket from 'ws';
import { describe, expect, it } from 'vitest';
import { configSchema, loadConfig } from '@keeco/config';
import { createPool, migrate } from '@keeco/storage';
import {
  CollaborationResourceService,
  PgCollaborationStore,
  type SaveResourceRequest
} from '@keeco/collaboration';
import {
  DocumentResourceSources,
  DocumentHostAttachments,
  PgCollaborationResources,
  PgCollaborationResourceProjection
} from '@keeco/execution-plane';
import { PgDocumentStore, documentDigest, type DocumentActor } from '@keeco/document';
import { ArtifactService, InMemoryBlobStore, PgArtifactMetaStore } from '@keeco/artifacts';
import { buildApp } from '../apps/api/src/app.js';
import { CHANNEL_PROTOCOL } from '../apps/api/src/collaboration-ws.js';

const describePg = existsSync('.local/test-database.yaml') ? describe : describe.skip;

describePg('collaboration resource catalog and independent source authorities', () => {
  it('persists original HTTP contracts, exact receipts, CAS history and owner-scoped sources', async () => {
    const loaded = await loadConfig('.local/test-database.yaml');
    if (!loaded.database) throw new Error('Integration database required');
    const schema = `resources_${randomBytes(8).toString('hex')}`;
    const database = { ...loaded.database, schema, maxConnections: 1 };
    const pool = createPool(database, () => {});
    let api: Awaited<ReturnType<typeof buildApp>> | undefined;
    let socket: WebSocket | undefined;
    try {
      await migrate(pool, resolve('migrations'), schema);
      const config = configSchema.parse({ database, logging: { level: 'silent' } });
      api = await buildApp(config);
      const register = async (email: string) => {
        const response = await api!.app.inject({
          method: 'POST',
          url: '/api/v1/auth/register',
          payload: { email, password: 'resources-test-password-123' }
        });
        expect(response.statusCode, response.body).toBe(201);
        const cookies = response.headers['set-cookie'];
        const cookie = (Array.isArray(cookies) ? cookies[0] : cookies)?.split(';')[0];
        if (!cookie) throw new Error('Cookie missing');
        const headers = { cookie };
        const me = await api!.app.inject({ url: '/api/v1/me', headers });
        return {
          headers,
          actor: { tenantId: response.json().tenantId as string, userId: me.json().id as string }
        };
      };
      const owner = await register('resources@example.test');
      const foreign = await register('foreign-resources@example.test');
      // US11 slice (a): the v1 REST create face mints unified Sessions now;
      // the resource catalog is transitional historical machinery keyed by
      // real collaborations rows, so this suite seeds them directly on the
      // store (the routes and the service never consult the compat layer).
      const seedCollaboration = async (
        actor: { tenantId: string; userId: string },
        title: string
      ) => {
        const id = `colb_res_${randomBytes(6).toString('hex')}`;
        await new PgCollaborationStore(pool).createCollaboration({
          collaborationId: id,
          kind: 'group',
          purpose: 'general',
          title,
          ownerId: actor.userId,
          tenantId: actor.tenantId,
          workspaceId: 'default',
          now: new Date()
        });
        return id;
      };
      const cid = await seedCollaboration(owner.actor, 'Resources');
      const documents = new PgDocumentStore(pool);
      const meta = new PgArtifactMetaStore(pool);
      const artifacts = new ArtifactService(meta, new InMemoryBlobStore());
      const attachments = new DocumentHostAttachments(artifacts, meta);
      const sources = new DocumentResourceSources(documents, attachments);
      const store = new PgCollaborationResources(pool);
      const service = new CollaborationResourceService(store, sources);
      const seedDocument = async (actor: DocumentActor, version: number, text: string) => {
        const content = Buffer.from(text),
          digest = documentDigest(content);
        await documents.commitBatch(actor, 'shared-document-id', {
          expectedVersion: version - 1,
          revision: {
            id: 'shared-document-id',
            version,
            content,
            digest,
            format: 'markdown',
            sourceName: 'draft.md'
          },
          proposals: [],
          receipt: { key: `revision-${version}`, digest, response: { version } }
        });
        return `sha256:${digest}`;
      };
      const digest = await seedDocument(owner.actor, 1, 'real document bytes');
      const request: SaveResourceRequest = {
        collaborationId: cid,
        requestId: 'first',
        expectedRevision: 0,
        kind: 'artifact',
        type: 'document',
        title: 'Human title',
        summary: 'searchable summary\n第二行说明',
        status: 'draft',
        folderPath: 'Drafts',
        tags: ['team'],
        source: { kind: 'document', id: 'shared-document-id', version: 1, digest, name: 'draft.md' }
      };
      const post = (body: SaveResourceRequest, headers = owner.headers, prefix = '/api/v1') =>
        api!.app.inject({
          method: 'POST',
          url: `${prefix}/collaboration-resources`,
          headers,
          payload: body
        });
      expect((await post(request, foreign.headers)).statusCode).toBe(403);
      expect(
        (
          await api.app.inject({
            method: 'POST',
            url: '/api/v1/collaboration-resources',
            payload: request
          })
        ).statusCode
      ).toBe(401);
      expect(
        (
          await post({
            ...request,
            source: { ...request.source, digest: `sha256:${'0'.repeat(64)}` }
          })
        ).statusCode
      ).toBe(400);
      const saved = await post(request, owner.headers, '/api/self/v1');
      expect(saved.statusCode, saved.body).toBe(200);
      const first = saved.json();
      expect(first).toMatchObject({
        revision: 1,
        sourceOwnerId: owner.actor.userId,
        title: 'Human title'
      });
      const origin = await api.app.listen({ host: '127.0.0.1', port: 0 });
      socket = new WebSocket(
        `${origin.replace('http:', 'ws:')}/api/self/v1/collaboration-channel?collaborationId=${cid}`,
        CHANNEL_PROTOCOL,
        { headers: { ...owner.headers, origin } }
      );
      const frames: Record<string, unknown>[] = [];
      socket.on('message', (raw) =>
        frames.push(JSON.parse(String(raw)) as Record<string, unknown>)
      );
      await once(socket, 'open');
      await expect
        .poll(() => frames.find((frame) => frame['type'] === 'collaboration.resource.updated'), {
          timeout: 5000
        })
        .toMatchObject({
          collaborationId: cid,
          actor: { type: 'service', id: 'keeco' },
          payload: { resourceId: first.id, revision: 1, kind: 'artifact' }
        });
      socket.close();
      await once(socket, 'close');
      socket = undefined;
      expect((await post(request)).json()).toEqual(first);
      expect((await post({ ...request, title: 'different' })).statusCode).toBe(409);
      const updates = await Promise.all(
        ['update-a', 'update-b'].map((requestId) =>
          post({ ...request, requestId, expectedRevision: 1, title: requestId })
        )
      );
      expect(updates.map((result) => result.statusCode).sort()).toEqual([200, 409]);
      expect((await post(request)).json()).toEqual(first); // replay original result after a later update
      expect(
        (
          await pool.query(
            "SELECT count(*) FROM collaboration_events WHERE collaboration_id=$1 AND type='collaboration.resource.updated'",
            [cid]
          )
        ).rows[0].count
      ).toBe('2');
      const listUrl = `/api/v1/collaboration-resources?collaborationId=${cid}&kind=artifact&limit=1&query=SEARCHABLE`;
      const list = await api.app.inject({ url: listUrl, headers: owner.headers });
      expect(list.statusCode, list.body).toBe(200);
      expect(list.json()).toMatchObject({ total: 1, hasMore: false, data: [{ revision: 2 }] });
      expect(
        (
          await api.app.inject({
            url: listUrl.replace('limit=1', 'limit=0'),
            headers: owner.headers
          })
        ).json().total
      ).toBe(1);
      expect(
        (await post({ ...request, requestId: 'nul', expectedRevision: 2, title: 'invalid\0title' }))
          .statusCode
      ).toBe(400);
      expect((await api.app.inject({ url: listUrl, headers: foreign.headers })).statusCode).toBe(
        403
      );
      expect(
        (await api.app.inject({ url: `${listUrl}&offset=2`, headers: owner.headers })).json()
      ).toMatchObject({ total: 1, data: [] });
      expect(
        (
          await api.app.inject({
            url: `/api/v1/collaboration-resources?collaborationId=${cid}&query=%25`,
            headers: owner.headers
          })
        ).json().total
      ).toBe(0); // literal substring, not SQL wildcard
      const historyUrl = `/api/self/v1/collaboration-resource-history?collaborationId=${cid}&resourceId=${first.id}`;
      expect(
        (await api.app.inject({ url: historyUrl, headers: owner.headers }))
          .json()
          .data.map((row: { revision: number }) => row.revision)
      ).toEqual([2, 1]);
      expect(
        (
          await api.app.inject({ url: `${historyUrl}&beforeRevision=2`, headers: owner.headers })
        ).json().data
      ).toEqual([first]);
      expect(
        (
          await api.app.inject({
            url: historyUrl.replace(first.id, 'missing'),
            headers: owner.headers
          })
        ).statusCode
      ).toBe(404);
      expect(
        (
          await post({
            ...request,
            expectedRevision: 2,
            requestId: 'bad-derived',
            derivedFromId: first.id
          })
        ).statusCode
      ).toBe(400);
      expect(
        (
          await post({
            ...request,
            expectedRevision: 2,
            requestId: 'bad-matter',
            matterId: 'not-bound'
          })
        ).statusCode
      ).toBe(400);
      // Source IDs are owner scoped. Same-named content held by another member cannot replace the source owner.
      const peer = { ...owner.actor, userId: 'peer' };
      await pool.query(
        `INSERT INTO collaboration_participants (id,collaboration_id,principal_type,principal_id,role,participant_scope,status,added_by,created_at,updated_at)
        VALUES ('peer-member',$1,'human','peer','contributor','collaboration','active',$2,now(),now())`,
        [cid, owner.actor.userId]
      );
      const metadataEdit = await service.save(peer, {
        ...request,
        source: first.source,
        requestId: 'peer-edit',
        expectedRevision: 2,
        title: 'Shared edit'
      });
      expect(metadataEdit).toMatchObject({
        revision: 3,
        sourceOwnerId: owner.actor.userId,
        createdBy: owner.actor.userId,
        updatedBy: 'peer'
      });
      for (const update of ["role='observer'", "status='invited'", "participant_scope='task'"]) {
        await pool.query(
          `UPDATE collaboration_participants SET role='contributor',status='active',participant_scope='collaboration' WHERE id='peer-member'`
        );
        await pool.query(`UPDATE collaboration_participants SET ${update} WHERE id='peer-member'`);
        await expect(
          service.save(peer, {
            ...request,
            source: first.source,
            requestId: 'peer-edit',
            expectedRevision: 2,
            title: 'Shared edit'
          })
        ).rejects.toMatchObject({ code: 'collaboration_access_denied' });
      }
      await pool.query(
        "UPDATE collaboration_participants SET role='contributor',status='active',participant_scope='collaboration' WHERE id='peer-member'"
      );
      const peerDigest = await seedDocument(peer, 1, 'peer owned bytes');
      await expect(
        service.save(peer, {
          ...request,
          requestId: 'hijack',
          expectedRevision: 3,
          source: { ...request.source, digest: peerDigest }
        })
      ).rejects.toMatchObject({ code: 'collaboration_access_denied' });
      const nextDigest = await seedDocument(owner.actor, 2, 'updated document bytes');
      const advanced = await service.save(owner.actor, {
        ...request,
        requestId: 'advance',
        expectedRevision: 3,
        source: { ...request.source, version: 2, digest: nextDigest }
      });
      expect(advanced.revision).toBe(4);
      await expect(
        service.save(owner.actor, { ...request, requestId: 'downgrade', expectedRevision: 4 })
      ).rejects.toMatchObject({ code: 'resource_conflict' });
      // Authority replaces untrusted attachment metadata, while ownership and digest remain exact.
      await attachments.publish(owner.actor, {
        id: 'attachment-one',
        name: 'actual.txt',
        mediaType: 'text/plain',
        content: Buffer.from('artifact bytes')
      });
      const attachmentMetadata = await attachments.metadata(owner.actor, 'attachment-one');
      const material = await service.save(owner.actor, {
        ...request,
        requestId: 'attachment',
        kind: 'material',
        source: {
          kind: 'attachment',
          id: 'attachment-one',
          version: 1,
          digest: attachmentMetadata.digest,
          name: 'forged.txt',
          mediaType: 'forged/type',
          sizeBytes: 999
        }
      });
      expect(material.source).toMatchObject({
        name: 'actual.txt',
        mediaType: 'text/plain',
        sizeBytes: 14
      });
      await expect(sources.verify(peer, material.source)).rejects.toMatchObject({
        code: 'resource_invalid'
      });
      // A later removal must be checked again after the source authority's asynchronous read.
      const delayed = new CollaborationResourceService(store, {
        async verify(actor, source) {
          const result = await sources.verify(actor, source);
          await pool.query(
            "UPDATE collaboration_participants SET status='removed' WHERE id='peer-member'"
          );
          return result;
        }
      });
      await expect(
        delayed.save(peer, {
          ...request,
          requestId: 'revocation-race',
          kind: 'material',
          source: { ...request.source, digest: peerDigest }
        })
      ).rejects.toMatchObject({ code: 'collaboration_access_denied' });
      await expect(
        service.save(peer, {
          ...request,
          source: first.source,
          requestId: 'peer-edit',
          expectedRevision: 2,
          title: 'Shared edit'
        })
      ).rejects.toMatchObject({ code: 'collaboration_access_denied' });
      // The event and all three catalog records share one commit.
      await pool.query(`CREATE FUNCTION reject_resource_event() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF NEW.type='collaboration.resource.updated' THEN RAISE EXCEPTION 'injected event failure'; END IF; RETURN NEW; END; $$;
        CREATE TRIGGER reject_resource_event BEFORE INSERT ON collaboration_events FOR EACH ROW EXECUTE FUNCTION reject_resource_event()`);
      const failed = await post({
        ...request,
        requestId: 'atomic-failure',
        expectedRevision: 4,
        source: advanced.source
      });
      expect(failed.statusCode).toBe(503);
      expect(
        (await service.history(owner.actor, cid, first.id)).map((row) => row.revision)
      ).toEqual([4, 3, 2, 1]);
      expect(
        (
          await pool.query(
            "SELECT count(*) FROM collaboration_resource_commands WHERE request_id='atomic-failure'"
          )
        ).rows[0].count
      ).toBe('0');
      await pool.query('DROP TRIGGER reject_resource_event ON collaboration_events');
      await api.app.close();
      api = await buildApp(config);
      const restarted = await api.app.inject({ url: historyUrl, headers: owner.headers });
      expect(restarted.statusCode, restarted.body).toBe(200);
      expect(restarted.json().data[0]).toEqual(advanced);
      for (let revision = 4; revision < 55; revision++) {
        await service.save(owner.actor, {
          ...request,
          requestId: `history-${revision}`,
          expectedRevision: revision,
          source: advanced.source
        });
      }
      const historyPage = await service.history(owner.actor, cid, first.id);
      expect(historyPage.map((row) => row.revision)).toEqual(
        Array.from({ length: 50 }, (_, index) => 55 - index)
      );
      expect(
        (await service.history(owner.actor, cid, first.id, 6)).map((row) => row.revision)
      ).toEqual([5, 4, 3, 2, 1]);
      // A human Document commit queues catalog convergence in the same DB
      // transaction. A catalog event failure must roll back the derived update
      // while leaving the revision job retryable across the next drain.
      await pool.query(`CREATE FUNCTION reject_document_resource_event() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF NEW.type='collaboration.resource.updated' THEN RAISE EXCEPTION 'injected document projection fault'; END IF; RETURN NEW; END; $$;
        CREATE TRIGGER reject_document_resource_event BEFORE INSERT ON collaboration_events FOR EACH ROW EXECUTE FUNCTION reject_document_resource_event()`);
      const thirdDigest = await seedDocument(owner.actor, 3, 'human revision after catalog save');
      const documentProjection = new PgCollaborationResourceProjection(
        pool,
        service,
        async () => true,
        store
      );
      await documentProjection.drain(64);
      expect(
        (
          await service.list(owner.actor, {
            collaborationId: cid,
            kind: '',
            query: '',
            offset: 0,
            limit: 10
          })
        ).data.find((resource) => resource.id === first.id)?.source.version
      ).toBe(2);
      expect(
        Number(
          (
            await pool.query(
              `SELECT failures FROM document_resource_projection_jobs
               WHERE tenant_id=$1 AND owner_user_id=$2 AND document_id='shared-document-id' AND version=3`,
              [owner.actor.tenantId, owner.actor.userId]
            )
          ).rows[0]?.failures ?? 0
        )
      ).toBeGreaterThan(0);
      await pool.query('DROP TRIGGER reject_document_resource_event ON collaboration_events');
      await pool.query(
        `UPDATE document_resource_projection_jobs SET available_at=now()
         WHERE tenant_id=$1 AND owner_user_id=$2 AND document_id='shared-document-id' AND version=3`,
        [owner.actor.tenantId, owner.actor.userId]
      );
      await documentProjection.drain(64);
      const synchronized = (
        await service.list(owner.actor, {
          collaborationId: cid,
          kind: '',
          query: '',
          offset: 0,
          limit: 10
        })
      ).data.find((resource) => resource.id === first.id)!;
      expect(synchronized).toMatchObject({
        revision: 56,
        title: advanced.title,
        source: { version: 3, digest: thirdDigest },
        updatedBy: owner.actor.userId
      });
      await documentProjection.drain(64);
      expect((await service.history(owner.actor, cid, first.id))[0]).toEqual(synchronized);
      expect(
        (
          await pool.query(
            `SELECT count(*) FROM document_resource_projection_jobs
             WHERE tenant_id=$1 AND owner_user_id=$2 AND document_id='shared-document-id' AND version=3`,
            [owner.actor.tenantId, owner.actor.userId]
          )
        ).rows[0].count
      ).toBe('0');
      await pool.query(
        'ALTER TABLE collaboration_resources RENAME TO resources_temporarily_unavailable'
      );
      const unavailable = await api.app.inject({ url: listUrl, headers: owner.headers });
      expect(unavailable.statusCode, unavailable.body).toBe(503);
      await pool.query(
        'ALTER TABLE resources_temporarily_unavailable RENAME TO collaboration_resources'
      );
      // Catalog cascade does not delete independently owned bytes or Document revisions.
      await pool.query('DELETE FROM collaboration_events WHERE collaboration_id=$1', [cid]);
      await pool.query('DELETE FROM collaboration_participants WHERE collaboration_id=$1', [cid]);
      await pool.query('DELETE FROM collaborations WHERE id=$1', [cid]);
      for (const table of [
        'collaboration_resources',
        'collaboration_resource_revisions',
        'collaboration_resource_commands'
      ]) {
        expect((await pool.query(`SELECT count(*) FROM ${table}`)).rows[0].count).toBe('0');
      }
      expect(
        await documents.readRevisionMetadata(owner.actor, 'shared-document-id', 2)
      ).toMatchObject({ digest: nextDigest.slice(7) });
      expect((await attachments.read(owner.actor, 'attachment-one')).content.toString()).toBe(
        'artifact bytes'
      );
      const foreignId = await seedCollaboration(foreign.actor, 'To delete');
      const foreignDigest = await seedDocument(foreign.actor, 1, 'foreign private document');
      const foreignRequest = {
        ...request,
        collaborationId: foreignId,
        source: { ...request.source, digest: foreignDigest }
      };
      expect((await post(foreignRequest, foreign.headers)).statusCode).toBe(200);
      const purged = await api.app.inject({
        method: 'POST',
        url: '/api/v1/account/purge',
        headers: foreign.headers,
        payload: { currentPassword: 'resources-test-password-123', confirmation: 'close-account' }
      });
      expect(purged.statusCode, purged.body).toBe(200);
      for (const table of [
        'collaboration_resources',
        'collaboration_resource_revisions',
        'collaboration_resource_commands'
      ]) {
        expect(
          (
            await pool.query(`SELECT count(*) FROM ${table} WHERE tenant_id=$1`, [
              foreign.actor.tenantId
            ])
          ).rows[0].count
        ).toBe('0');
      }
      // Check each new table's deletion barrier independently of its foreign keys.
      await expect(
        pool.query(
          `INSERT INTO collaboration_resources (tenant_id,collaboration_id,id,kind,source_kind,source_id,revision,snapshot,updated_at) VALUES ($1,$2,'late','artifact','document','x',1,'{}',now())`,
          [foreign.actor.tenantId, foreignId]
        )
      ).rejects.toMatchObject({ code: '23514' });
      await expect(
        pool.query(
          `INSERT INTO collaboration_resource_revisions (tenant_id,collaboration_id,resource_id,revision,snapshot) VALUES ($1,$2,'late',1,'{}')`,
          [foreign.actor.tenantId, foreignId]
        )
      ).rejects.toMatchObject({ code: '23514' });
      await expect(
        pool.query(
          `INSERT INTO collaboration_resource_commands (tenant_id,collaboration_id,actor_id,request_id,digest,result) VALUES ($1,$2,'late','late','digest','{}')`,
          [foreign.actor.tenantId, foreignId]
        )
      ).rejects.toMatchObject({ code: '23514' });
    } finally {
      socket?.terminate();
      await api?.app.close();
      await pool.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
      await pool.end();
    }
  }, 60000);
});
