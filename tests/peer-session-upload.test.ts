import { randomBytes, createHash } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { newEntityId } from '@keeco/ids';
import { configSchema } from '@keeco/config';
import { createIsolatedPeerHost } from './helpers/peer-host.js';

it('uploads through TLS into the session owner and refuses cross-session, altered chunks and revoked grants', async () => {
  const root = await mkdtemp(join(tmpdir(), 'keeco-peer-upload-'));
  const phone = await createIsolatedPeerHost(root, 'phone');
  const desktop = await createIsolatedPeerHost(root, 'desktop');
  try {
    const row = (
      await desktop.runtime.runtime.context.sqliteDatabase.query(
        'SELECT u.tenant_id,a.owner_user_id FROM identity_accounts a JOIN identity_users u ON u.id=a.owner_user_id WHERE a.id=?',
        [desktop.accountId]
      )
    ).rows[0]!;
    const sessions = [newEntityId(), newEntityId()];
    for (const sessionId of sessions)
      await desktop.runtime.runtime.context.personalLocalSessions.store.createSession({
        sessionId,
        tenantId: String(row.tenant_id),
        workspaceId: configSchema.parse({}).runtime.workspaceId,
        ownerType: 'human',
        ownerId: String(row.owner_user_id),
        title: '附件隔离验收',
        now: new Date()
      });
    const sessionId = sessions[0]!;
    const invitation = await desktop.command<{ code: string }>('invite');
    const { pairingId } = await phone.command<{ pairingId: string }>('join', {
      code: invitation.code
    });
    await desktop.command('decide', { pairingId, approve: true });
    await phone.command('sync', { pairingId });
    const pair = await phone.service.trust.owned(phone.token, pairingId);
    const approve = (actions: string[]) =>
      desktop.command<{ id: string }>('grant', {
        pairingId,
        resourceId: pair.peerDeviceId,
        action: 'session.access',
        session: { sessionIds: sessions, actions },
        purpose: '隔离附件验收',
        ttlSeconds: 900
      });
    let grant = await approve(['read', 'input.submit']);
    const raw = (path: string, body: unknown, selected = sessionId) =>
      phone.post('/api/v1/connectors/devices/lan/sessions-request', {
        version: 1,
        pairingId,
        grantId: grant.id,
        targetDeviceId: pair.peerDeviceId,
        sessionId: selected,
        path,
        method: 'POST',
        query: {},
        body
      });
    const send = async (operation: string, body: unknown) => {
      const response = await raw(`/api/v1/sessions/${sessionId}/attachments/${operation}`, body);
      expect(response.statusCode, response.body).toBe(200);
      expect(response.json().status, response.body).toBeLessThan(300);
      return response.json().body;
    };
    const bytes = randomBytes(700000);
    const manifest = {
      name: 'selected-photo.bin',
      mediaType: 'application/octet-stream',
      sizeBytes: bytes.length
    };
    expect(
      (await raw(`/api/v1/sessions/${sessionId}/attachments/begin`, manifest)).statusCode
    ).toBe(403);
    grant = await approve(['read', 'input.submit', 'attachment.submit']);
    const upload = await send('begin', manifest);
    expect(upload.chunkBytes).toBe(262144);
    for (let offset = 0; offset < bytes.length; offset += upload.chunkBytes) {
      const body = {
        uploadId: upload.uploadId,
        offset,
        data: bytes.subarray(offset, offset + upload.chunkBytes).toString('base64')
      };
      const appended = await send('append', body);
      expect(appended.receivedBytes).toBe(Math.min(bytes.length, offset + upload.chunkBytes));
      if (offset === 0) {
        expect(await send('append', body)).toEqual(appended);
        const changed = await raw(`/api/v1/sessions/${sessionId}/attachments/append`, {
          ...body,
          data: Buffer.alloc(upload.chunkBytes).toString('base64')
        });
        expect(changed.statusCode, changed.body).toBe(409);
      }
    }
    expect(await send('commit', { uploadId: upload.uploadId })).toEqual({ state: 'pending' });
    let committed: { state: string; attachment?: { id: string; contentDigest: string } } | undefined;
    await expect.poll(async () => { committed = await send('status', { uploadId: upload.uploadId }); return committed?.state; }, { timeout: 15000, interval: 100 }).toBe('completed');
    const attachment = committed!.attachment!;
    expect(attachment.contentDigest).toBe(
      'sha256:' + createHash('sha256').update(bytes).digest('hex')
    );
    expect(await send('commit', { uploadId: upload.uploadId })).toEqual(committed);
    expect((await send('detail', { attachmentId: attachment.id })).id).toBe(attachment.id);
    const chunks: Buffer[] = [];
    let offset = 0;
    while (offset < bytes.length) {
      const packet = await send('read', { attachmentId: attachment.id, offset });
      const chunk = Buffer.from(packet.data, 'base64');
      expect(chunk.length).toBeLessThanOrEqual(65536);
      expect(packet.offset).toBe(offset);
      offset += chunk.length;
      expect(packet.nextOffset).toBe(offset);
      expect(packet.done).toBe(offset === bytes.length);
      chunks.push(chunk);
    }
    expect(Buffer.concat(chunks).equals(bytes)).toBe(true);
    const cross = await raw(
      `/api/v1/sessions/${sessions[1]}/attachments/detail`,
      { attachmentId: attachment.id },
      sessions[1]
    );
    expect(cross.statusCode, cross.body).toBe(403);
    const read = await desktop.runtime.app.inject({
      method: 'GET',
      url: `/api/self/v1/agent-attachments/download?attachmentId=${attachment.id}`,
      headers: desktop.headers
    });
    expect(read.statusCode, read.body).toBe(200);
    expect(read.rawPayload.equals(bytes)).toBe(true);
    const draft = await raw('/api/v1/session-drafts', {});
    const submitted = await raw('/api/v1/session-inputs', {
      submissionToken: draft.json().body.submissionToken,
      sessionId,
      kind: 'context',
      text: '所选文件',
      attachmentVersionIds: [attachment.id]
    });
    expect(submitted.json().status, submitted.body).toBeLessThan(300);
    const wrongDraft = await raw('/api/v1/session-drafts', {}, sessions[1]);
    const wrongInput = await raw(
      '/api/v1/session-inputs',
      {
        submissionToken: wrongDraft.json().body.submissionToken,
        sessionId: sessions[1],
        kind: 'context',
        text: '越界附件',
        attachmentVersionIds: [attachment.id]
      },
      sessions[1]
    );
    expect(wrongInput.statusCode, wrongInput.body).toBe(403);
    // A new read-only grant can read session-bound bytes uploaded under an older grant.
    await desktop.command('revoke-grant', { pairingId, grantId: grant.id });
    grant = await approve(['read']);
    expect((await send('detail', { attachmentId: attachment.id })).id).toBe(attachment.id);
    expect((await raw(`/api/v1/sessions/${sessionId}/attachments/begin`, manifest)).statusCode).toBe(403);
    await desktop.restart();
    expect((await send('detail', { attachmentId: attachment.id })).id).toBe(attachment.id);
    await desktop.command('revoke-grant', { pairingId, grantId: grant.id });
    expect(
      (
        await raw(`/api/v1/sessions/${sessionId}/attachments/detail`, {
          attachmentId: attachment.id
        })
      ).statusCode
    ).toBe(403);
  } finally {
    await phone.close();
    await desktop.close();
    await rm(root, { recursive: true, force: true });
  }
}, 90000);
