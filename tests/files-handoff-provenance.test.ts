import { mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { expect, it, vi } from 'vitest';
import { newEntityId } from '@keeco/ids';
import { SqliteDatabase } from '@keeco/storage';
import {
  ArtifactService,
  SqliteArtifactMetaStore,
  FsBlobStore,
  artifactHandoffSnapshot
} from '@keeco/artifacts';
import { SqliteHandoffStore } from '@keeco/session';
import { ensureTestLocalOwner } from './helpers/local-owner.js';
import { LocalArtifactHandoff } from '../apps/api/src/local-artifact-handoff.js';
import {
  createPersonalFileReadBoundary,
  isPersonalFileArtifact
} from '../apps/api/src/local-file-ownership.js';

it.each([false, true])(
  'preserves verified personal provenance and v1 continuation (legacy=%s)',
  async (legacy) => {
    const root = await mkdtemp(join(tmpdir(), 'keeco-file-provenance-'));
    const databases: SqliteDatabase[] = [];
    try {
      const boot = async (name: string) => {
        const db = await SqliteDatabase.open(join(root, name + '.sqlite'));
        databases.push(db);
        const meta = new SqliteArtifactMetaStore(db);
        await meta.initialize();
        const artifacts = new ArtifactService(meta, new FsBlobStore(join(root, name)));
        const store = new SqliteHandoffStore(db);
        await store.initialize();
        const nodeId = newEntityId();
        const owner = {
          ...(await ensureTestLocalOwner(db)),
          pairingId: newEntityId(),
          grantId: newEntityId()
        };
        let allowed = true,
          oldWriter = legacy && name === 'a';
        const resources = artifacts.authorityHandoff!;
        const snapshot = resources.snapshot;
        resources.snapshot = async (...args) => {
          const current = await snapshot(...args);
          if (!oldWriter) return current;
          const d = JSON.parse(current);
          return JSON.stringify({
            version: 1,
            id: d.id,
            name: d.name,
            mediaType: d.mediaType,
            sizeBytes: d.sizeBytes,
            digest: d.digest,
            createdAt: d.createdAt,
            updatedAt: d.updatedAt,
            content: d.content
          });
        };
        const resourceGetter = vi
          .spyOn(artifacts, 'authorityHandoff', 'get')
          .mockReturnValue(resources);
        const read = createPersonalFileReadBoundary(
          artifacts,
          meta,
          async (_actor, validate, action) => {
            await validate();
            if (!allowed) throw new Error('files_read_denied');
            const result = await action();
            await validate();
            if (!allowed) throw new Error('files_read_denied');
            return result;
          }
        );
        const handoff = new LocalArtifactHandoff({
          store,
          artifacts,
          nodeId: () => nodeId,
          governance: { verify: async () => ({ allowed: true, policyRevision: 1 }) },
          authorizeSource: read
        });
        resourceGetter.mockRestore();
        return {
          db,
          meta,
          artifacts,
          store,
          nodeId,
          owner,
          handoff,
          read,
          upgrade: () => {
            oldWriter = false;
          },
          allow: (value: boolean) => {
            allowed = value;
          }
        };
      };
      const a = await boot('a'),
        b = await boot('b'),
        c = await boot('c');
      const original = (
        await a.artifacts.put({
          tenantId: a.owner.tenantId,
          createdBy: a.owner.userId,
          name: 'personal.txt',
          mediaType: 'text/plain',
          idempotencyKey: `document-host:${a.owner.userId}:${newEntityId()}`,
          content: (async function* () {
            yield Buffer.from('private original bytes');
          })()
        })
      ).record;
      const prepared = await a.handoff.prepare(a.owner, original.id, b.nodeId);
      a.upgrade();
      const retried = await a.handoff.prepare(a.owner, original.id, b.nodeId);
      expect(retried.record.transferId).toBe(prepared.record.transferId);
      expect(retried.record.manifest!.digest).toBe(prepared.record.manifest!.digest);
      expect(retried.snapshot).toBe(prepared.snapshot);
      const altered = JSON.stringify({
        ...JSON.parse(prepared.snapshot),
        personalSource: 'forged-personal-source'
      });
      await expect(b.handoff.stage(b.owner, prepared.record, altered)).rejects.toThrow();
      await b.handoff.stage(b.owner, prepared.record, prepared.snapshot);
      await expect(b.read(b.owner, original.id, async () => true)).rejects.toThrow();
      const sealed = await a.handoff.seal(prepared.record.transferId);
      await b.handoff.activate(b.owner, sealed.record, sealed.proof);
      await a.handoff.complete(sealed.record.transferId, sealed.proof);
      await b.handoff.complete(sealed.record.transferId, sealed.proof);
      const target = await b.artifacts.get(b.owner.tenantId, original.id);
      expect(target.id).toBe(original.id);
      expect(target.createdBy).toBe(b.owner.userId);
      if (legacy) {
        expect(await isPersonalFileArtifact(b.meta, b.owner, target)).toBe(false);
        const originalRead = await b.artifacts.open(b.owner.tenantId, original.id);
        const chunks: Uint8Array[] = [];
        for await (const chunk of originalRead.stream) chunks.push(chunk);
        expect(Buffer.concat(chunks).toString()).toBe('private original bytes');
        return;
      }
      expect(await isPersonalFileArtifact(b.meta, b.owner, target)).toBe(true);
      const snapshot = await b.read(b.owner, original.id, () =>
        b.artifacts.authorityHandoff!.snapshot(b.owner, original.id)
      );
      expect(artifactHandoffSnapshot(original.id, snapshot).bytes).toEqual(
        new Uint8Array(Buffer.from('private original bytes'))
      );
      b.allow(false);
      await expect(b.read(b.owner, original.id, async () => true)).rejects.toThrow(
        'files_read_denied'
      );
      await expect(b.handoff.prepare(b.owner, original.id, c.nodeId)).rejects.toThrow(
        'files_read_denied'
      );
      b.allow(true);
      const onward = await b.handoff.prepare(b.owner, original.id, c.nodeId);
      await c.handoff.stage(c.owner, onward.record, onward.snapshot);
      const nextSeal = await b.handoff.seal(onward.record.transferId);
      await c.handoff.activate(c.owner, nextSeal.record, nextSeal.proof);
      expect(await c.read(c.owner, original.id, async () => true)).toBe(true);
      const internal = (
        await c.artifacts.put({
          tenantId: c.owner.tenantId,
          createdBy: c.owner.userId,
          name: 'internal.bin',
          mediaType: 'application/octet-stream',
          content: (async function* () {
            yield Buffer.from('internal');
          })()
        })
      ).record;
      await expect(c.read(c.owner, internal.id, async () => true)).rejects.toThrow();
      await expect(c.handoff.prepare(c.owner, internal.id, a.nodeId)).rejects.toThrow();
    } finally {
      for (const db of databases.reverse()) await db.close();
      await rm(root, { recursive: true, force: true });
    }
  }
);

it('upgrades historical managed records once without making future recovery markers an ownership grant', async () => {
  const root = await mkdtemp(join(tmpdir(), 'keeco-file-provenance-upgrade-'));
  let db = await SqliteDatabase.open(join(root, 'owner.sqlite'));
  try {
    let meta = new SqliteArtifactMetaStore(db);
    await meta.initialize();
    const owner = await ensureTestLocalOwner(db);
    const artifacts = new ArtifactService(meta, new FsBlobStore(join(root, 'bytes')));
    const before = (
      await artifacts.put({
        tenantId: owner.tenantId,
        createdBy: owner.userId,
        name: 'legacy.txt',
        mediaType: 'text/plain',
        recoveryPolicy: 'retire-on-interruption',
        content: (async function* () {
          yield Buffer.from('original historical bytes');
        })()
      })
    ).record;
    expect(await isPersonalFileArtifact(meta, owner, before)).toBe(false);
    // Isolated pre-upgrade fixture: the historical domain versions exist, but the new migration has not run.
    await db.transaction([
      {
        sql: 'DELETE FROM keeco_schema_versions WHERE domain=?',
        params: ['artifact-personal-provenance']
      },
      {
        sql: 'DELETE FROM keeco_domain_migrations WHERE domain=?',
        params: ['artifact-personal-provenance']
      }
    ]);
    await db.close();
    db = await SqliteDatabase.open(join(root, 'owner.sqlite'));
    meta = new SqliteArtifactMetaStore(db);
    await meta.initialize();
    const after = (await meta.get(owner.tenantId, before.id))!;
    expect(after).toMatchObject({
      id: before.id,
      createdBy: owner.userId,
      personalSource: 'personal-file-v1',
      recoveryPolicy: 'retire-on-interruption'
    });
    expect(await isPersonalFileArtifact(meta, owner, after)).toBe(true);
    const later = new ArtifactService(meta, new FsBlobStore(join(root, 'bytes')));
    const internal = (
      await later.put({
        tenantId: owner.tenantId,
        createdBy: owner.userId,
        name: 'internal.txt',
        mediaType: 'text/plain',
        recoveryPolicy: 'retire-on-interruption',
        content: (async function* () {
          yield Buffer.from('internal bytes');
        })()
      })
    ).record;
    await meta.initialize();
    expect(
      await isPersonalFileArtifact(meta, owner, (await meta.get(owner.tenantId, internal.id))!)
    ).toBe(false);
  } finally {
    await db.close();
    await rm(root, { recursive: true, force: true });
  }
});
