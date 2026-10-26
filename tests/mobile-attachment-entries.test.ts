import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { newEntityId } from '@keeco/ids';
import { SqliteDatabase } from '@keeco/storage';
import { openTrustedAttachments } from '../apps/mobile/host/trusted-attachment-entries.js';
import type { TrustedAccountView } from '../apps/mobile/host/trusted-entries.js';
import { nativeBytes } from './helpers/mobile-artifact-native.js';

it('publishes chunked attachments through the shared owner, fences handles and reads the durable artifact after reopening', async () => {
  const root = await mkdtemp(join(tmpdir(), 'keeco-mobile-attachment-entry-'));
  const dbPath = join(root, 'owner.sqlite3');
  let db = await SqliteDatabase.open(dbPath);
  const native = nativeBytes();
  const account: TrustedAccountView = {
    accountId: newEntityId(), displayName: 'default', email: '',
    ownerUser: { tenantId: newEntityId(), userId: newEntityId(), status: 'active', email: '', displayName: 'default', roles: [] }
  };
  let current: TrustedAccountView | null = account;
  let now = Date.now();
  let host = await openTrustedAttachments(db, native.facility, async () => current, () => now);
  const call = async (operation: string, payload: unknown) => await host.entries.get(operation)!(payload) as Record<string, unknown>;
  try {
    const bytes = Buffer.alloc(90000, 42);
    const upload = await call('attachment.begin', { name: 'meeting.webm', mediaType: 'audio/webm', sizeBytes: bytes.length });
    const uploadId = upload.uploadId;
    const first = { uploadId, offset: 0, data: bytes.subarray(0, 65536).toString('base64') };
    expect(await call('attachment.append', first)).toEqual({ receivedBytes: 65536 });
    expect(await call('attachment.append', first)).toEqual({ receivedBytes: 65536 });
    expect(await call('attachment.commit', { uploadId })).toMatchObject({ ok: false, status: 409, code: 'attachment_incomplete' });
    expect(await call('attachment.append', { ...first, data: Buffer.alloc(65536, 2).toString('base64') })).toMatchObject({ ok: false, status: 409 });
    current = { ...account, accountId: newEntityId(), ownerUser: { ...account.ownerUser!, userId: newEntityId() } };
    expect(await call('attachment.append', first)).toMatchObject({ ok: false, status: 404 });
    current = account;
    await call('attachment.append', { uploadId, offset: 65536, data: bytes.subarray(65536).toString('base64') });
    const saved = await call('attachment.commit', { uploadId });
    expect(saved).toMatchObject({ name: 'meeting.webm', sizeBytes: bytes.length, status: 'ready', nativeInputReady: true });
    expect(saved.id).not.toBe(uploadId);
    expect(await call('attachment.commit', { uploadId })).toEqual(saved);
    expect(native.blobs.size).toBe(1);
    expect(await host.attachments.metadata({ tenantId: account.ownerUser!.tenantId, userId: account.ownerUser!.userId }, saved.id as string)).toMatchObject({ artifactId: saved.id, sizeBytes: bytes.length });

    const opened = await call('attachment.read.open', { id: saved.id });
    const chunk = await call('attachment.read', { readId: opened.readId, offset: 0 });
    expect(await call('attachment.read', { readId: opened.readId, offset: 0 })).toEqual(chunk);
    const tail = await call('attachment.read', { readId: opened.readId, offset: chunk.nextOffset });
    expect(tail.done).toBe(true);
    expect(Buffer.concat([Buffer.from(chunk.data as string, 'base64'), Buffer.from(tail.data as string, 'base64')])).toEqual(bytes);
    expect(native.reads.size).toBe(0);
    current = null;
    expect(await call('attachment.metadata', { id: saved.id })).toMatchObject({ ok: false, status: 401 });
    current = { ...account, ownerUser: { ...account.ownerUser!, userId: newEntityId() } };
    expect(await call('attachment.metadata', { id: saved.id })).toMatchObject({ ok: false, status: 404 });
    expect(await call('attachment.read', { readId: opened.readId, offset: 0 })).toMatchObject({ ok: false, status: 404 });
    current = account;
    const stale = await call('attachment.begin', { name: 'meeting.webm', mediaType: 'audio/webm', sizeBytes: 5 });
    now += 6 * 60 * 1000;
    expect(await call('attachment.cancel', { uploadId: stale.uploadId })).toMatchObject({ ok: false, status: 404 });
    await host.dispose(); await db.close();
    db = await SqliteDatabase.open(dbPath);
    host = await openTrustedAttachments(db, native.facility, async () => current, () => now);
    expect(await call('attachment.metadata', { id: saved.id })).toMatchObject({ artifactId: saved.id, sizeBytes: bytes.length });
    expect((await host.attachments.read({ tenantId: account.ownerUser!.tenantId, userId: account.ownerUser!.userId }, saved.id as string)).content).toEqual(new Uint8Array(bytes));
  } finally {
    await host.dispose(); await db.close(); await rm(root, { recursive: true, force: true });
  }
});

it('bounds upload allocation and rejects malformed payloads before native writes', async () => {
  const root = await mkdtemp(join(tmpdir(), 'keeco-mobile-attachment-bounds-'));
  const db = await SqliteDatabase.open(join(root, 'owner.sqlite3'));
  const native = nativeBytes();
  const host = await openTrustedAttachments(db, native.facility, async () => ({
    accountId: newEntityId(), displayName: 'default', email: '', ownerUser: null
  }));
  try {
    await expect(host.entries.get('attachment.begin')!({ name: 'recording', mediaType: 'audio/webm', sizeBytes: 17 * 1024 * 1024 })).rejects.toMatchObject({ code: 'trusted_payload_invalid' });
    expect(await host.entries.get('attachment.begin')!({ name: 'recording', mediaType: 'audio/webm', sizeBytes: 1 })).toMatchObject({ ok: false, status: 401 });
    expect(native.calls.filter(call => call.operation !== 'dispose')).toHaveLength(0);
  } finally { await host.dispose(); await db.close(); await rm(root, { recursive: true, force: true }); }
});
