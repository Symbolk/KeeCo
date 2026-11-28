import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import type { PeerGrantView } from '@keeco/contracts';
import { createIsolatedPeerHost } from './helpers/peer-host.js';
import { invokeNativePeerTool } from './helpers/native-peer-tool.js';

it('requires separate attachment byte and import grants and remaps independent history to target-owned materials', async () => {
  const root = await mkdtemp(join(tmpdir(), 'keeco-session-attachments-'));
  const a = await createIsolatedPeerHost(root, 'source'),
    b = await createIsolatedPeerHost(root, 'target');
  try {
    const form = new FormData();
    form.set(
      'file',
      new File(['authorized attachment content'], 'history.txt', { type: 'text/plain' })
    );
    const uploadRequest = new Request('http://127.0.0.1', { method: 'POST', body: form });
    const upload = await a.runtime.app.inject({
      method: 'POST',
      url: '/api/v1/agent-attachments',
      headers: { ...a.headers, 'content-type': uploadRequest.headers.get('content-type')! },
      payload: Buffer.from(await uploadRequest.arrayBuffer())
    });
    expect(upload.statusCode, upload.body).toBe(201);
    const attachmentId = upload.json().id as string;
    let sessionId = '';
    await invokeNativePeerTool(
      a,
      'agent.plan',
      { steps: [{ text: '读取附件', status: 'completed' }] },
      (_run, session) => {
        sessionId = session;
      },
      '附件已读取',
      [attachmentId]
    );
    const invitation = await b.command<{ code: string }>('invite');
    const { pairingId } = await a.command<{ pairingId: string }>('join', { code: invitation.code });
    await b.command('decide', { pairingId, approve: true });
    await a.command('sync', { pairingId });
    const pair = await a.service.trust.owned(a.token, pairingId);
    const grant = await a.command<PeerGrantView>('grant', {
      pairingId,
      resourceId: pair.localDeviceId,
      action: 'resource.sync',
      purpose: 'isolated history',
      ttlSeconds: 3600,
      sync: {
        resourceKind: 'session',
        resourceIds: [sessionId],
        includeContent: true,
        allowImport: true,
        retentionSeconds: 3600
      }
    });
    const scope = { pairingId, grantId: grant.id },
      input = { ...scope, resourceId: sessionId };
    const sync = (action: 'pull' | 'content' | 'import') =>
      b.runtime.runtime.context.peerSync.service.execute(
        b.accountId,
        action,
        action === 'pull' ? scope : input,
        async () => {}
      );
    let missing: unknown;
    await expect
      .poll(
        async () => {
          await sync('pull');
          try {
            missing = await sync('content');
            return true;
          } catch (error) {
            if (error instanceof Error && error.message === 'peer_sync_content_conflict')
              return false;
            throw error;
          }
        },
        { timeout: 15000 }
      )
      .toBe(true);
    expect(missing).toMatchObject({
      availability: 'missing-attachments',
      attachments: [],
      missingAttachments: [{ resourceId: attachmentId }]
    });
    await expect(sync('import')).rejects.toThrow('peer_sync_attachment_grant_required');
    const bytes = await a.command<PeerGrantView>('grant', {
      pairingId,
      resourceId: pair.localDeviceId,
      action: 'resource.sync',
      purpose: 'isolated attachment bytes',
      ttlSeconds: 3600,
      sync: {
        resourceKind: 'artifact',
        resourceIds: [attachmentId],
        includeContent: true,
        allowImport: false,
        retentionSeconds: 3600
      }
    });
    expect(await sync('content')).toMatchObject({
      availability: 'content',
      missingAttachments: []
    });
    await expect(sync('import')).rejects.toThrow('peer_sync_attachment_grant_required');
    await a.command('revoke-grant', { pairingId, grantId: bytes.id });
    const importedBytes = await a.command<PeerGrantView>('grant', {
      pairingId,
      resourceId: pair.localDeviceId,
      action: 'resource.sync',
      purpose: 'isolated independent attachment',
      ttlSeconds: 3600,
      sync: {
        resourceKind: 'artifact',
        resourceIds: [attachmentId],
        includeContent: true,
        allowImport: true,
        retentionSeconds: 3600
      }
    });
    const result = (await invokeNativePeerTool(b, 'device.sync.import', input)) as {
      resourceId: string;
    };
    expect(result.resourceId).not.toBe(sessionId);
    const row = (
      await b.runtime.runtime.context.sqliteDatabase.query(
        'SELECT import_origin FROM sessions WHERE id=?',
        [result.resourceId]
      )
    ).rows[0]!;
    const imported = JSON.parse(String(row.import_origin));
    const targetId = imported.context.flatMap(
      (section: { attachmentVersionIds?: string[] }) => section.attachmentVersionIds ?? []
    )[0];
    expect(targetId).toBeTruthy();
    expect(targetId).not.toBe(attachmentId);
    const read = () =>
      b.runtime.app.inject({
        url: '/api/v1/agent-attachments/text?attachmentId=' + targetId,
        headers: b.headers
      });
    const content = await read();
    expect(content.statusCode, content.body).toBe(200);
    expect(content.json().content).toBe('authorized attachment content');
    await a.command('revoke-grant', { pairingId, grantId: grant.id });
    await a.command('revoke-grant', { pairingId, grantId: importedBytes.id });
    expect((await read()).statusCode).toBe(200);
    expect(
      (await b.runtime.runtime.context.sqliteDatabase.query('SELECT count(*) AS n FROM agent_runs'))
        .rows[0]?.n
    ).toBe(1);
  } finally {
    await a.close();
    await b.close();
    await rm(root, { recursive: true, force: true });
  }
}, 300_000);
