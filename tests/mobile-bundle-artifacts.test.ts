import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { it, expect } from 'vitest';
import { SqliteDatabase } from '@keeco/storage';
import { blobKeyForDigest } from '@keeco/artifacts';
import { newEntityId } from '@keeco/ids';
import { sha256BytesHex } from '@keeco/contracts/sha256';
import {
  BundleArtifactBlobs,
  openBundleArtifacts,
  withBundleArtifactReads
} from '../apps/mobile/host/bundle-artifacts.js';
import { nativeBytes } from './helpers/mobile-artifact-native.js';

it('reopens retained Bundle bytes through the original Artifact owner and refuses tampered content or keys', async () => {
  const root = await mkdtemp(join(tmpdir(), 'keeco-mobile-bundle-artifacts-'));
  const path = join(root, 'owner.sqlite3');
  let db = await SqliteDatabase.open(path);
  const native = nativeBytes();
  try {
    const content = new TextEncoder().encode('{"name":"bundle"}');
    const digest = sha256BytesHex(content);
    const tenantId = newEntityId();
    const artifacts = await openBundleArtifacts(db);
    const { record } = await artifacts.put({
      tenantId,
      name: 'package.json',
      mediaType: 'application/json',
      createdBy: newEntityId(),
      idempotencyKey: 'bundle',
      expectedDigest: 'sha256:' + digest,
      content: (async function* () {
        yield content;
      })()
    });
    await db.close();
    db = await SqliteDatabase.open(path);
    const reopened = await openBundleArtifacts(db);
    expect((await reopened.get(tenantId, record.id)).digest).toBe('sha256:' + digest);
    const bytes = async (stream: AsyncIterable<Uint8Array>) => {
      const chunks = [];
      for await (const chunk of stream) chunks.push(Buffer.from(chunk));
      return Buffer.concat(chunks);
    };
    expect(await bytes((await reopened.open(tenantId, record.id)).stream)).toEqual(
      Buffer.from(content)
    );
    const blobs = await BundleArtifactBlobs.open(db);
    const composite = withBundleArtifactReads(native.store, blobs);
    expect(await bytes(await composite.openRead(blobKeyForDigest(digest, record.id)))).toEqual(
      Buffer.from(content)
    );
    expect(native.calls).toHaveLength(0);
    const changed = new Uint8Array([1, 2, 3]);
    await db.query('UPDATE plugin_bundle_blobs SET bytes=? WHERE key=?', [
      changed,
      blobKeyForDigest(digest, record.id)
    ]);
    await expect(composite.openRead(blobKeyForDigest(digest, record.id))).rejects.toThrow(
      'bundle_asset_unavailable'
    );
    await db.query('UPDATE plugin_bundle_blobs SET digest=? WHERE key=?', [
      sha256BytesHex(changed),
      blobKeyForDigest(digest, record.id)
    ]);
    await expect(composite.openRead(blobKeyForDigest(digest, record.id))).rejects.toThrow(
      'bundle_asset_unavailable'
    );
    await expect(reopened.get(newEntityId(), record.id)).rejects.toThrow();
  } finally {
    await db.close();
    await native.store.close();
    await rm(root, { recursive: true, force: true });
  }
});
