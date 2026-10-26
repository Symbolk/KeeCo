import { it, expect } from 'vitest';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createServer } from 'node:http';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { configSchema } from '@keeco/config';
import { newEntityId } from '@keeco/ids';
import { createIsolatedPeerHost } from './helpers/peer-host.js';

it.skipIf(!process.env.KEECO_ANDROID_PEER_SERIAL)('Android trusted runtime continues the independent desktop session over pinned TLS', async () => {
  const root = await mkdtemp(join(tmpdir(), 'keeco-peer-android-'));
  const b = await createIsolatedPeerHost(root, 'desktop');
  let calls = 0;
  const model = createServer(async (req, res) => {
    const chunks: Buffer[] = []; for await (const chunk of req) chunks.push(Buffer.from(chunk));
    const body = JSON.parse(Buffer.concat(chunks).toString());
    if (!body.stream) { res.end(JSON.stringify({ choices: [{ message: { role: 'assistant', content: 'Native remote session' }, finish_reason: 'stop' }] })); return; }
    calls++;
    res.writeHead(200, { 'content-type': 'text/event-stream' });
    res.end(`data: ${JSON.stringify({ choices: [{ index: 0, delta: { role: 'assistant', content: 'Native remote answer' }, finish_reason: null }] })}\n\ndata: ${JSON.stringify({ choices: [{ index: 0, delta: {}, finish_reason: 'stop' }] })}\n\ndata: [DONE]\n\n`);
  });
  let grantId: string | undefined;
  const sessionId = newEntityId();
  const target = (await b.status()).device!.deviceId;
  const fixture = createServer(async (req, res) => {
    try {
      const url = new URL(req.url!, 'http://127.0.0.1');
      res.setHeader('content-type', 'application/json');
      if (url.pathname === '/invitation') {
        const invitation = await b.command<{ code: string }>('invite');
        const wire = JSON.parse(Buffer.from(invitation.code, 'base64url').toString());
        // Android emulator's documented host alias reaches this isolated loopback listener.
        wire.endpoint = wire.endpoint.replace('127.0.0.1', '10.0.2.2');
        res.end(JSON.stringify({ code: Buffer.from(JSON.stringify(wire)).toString('base64url'), accountId: b.accountId }));
      } else if (url.pathname === '/grant') {
        const pairingId = url.searchParams.get('pairingId')!;
        await b.command('decide', { pairingId, approve: true });
        const grant = await b.command<{ id: string }>('grant', { pairingId, resourceId: target, action: 'session.access', session: { sessionIds: [sessionId], actions: ['read', 'input.submit'] }, purpose: 'native session access', ttlSeconds: 3600 });
        grantId = grant.id;
        res.end(JSON.stringify({ sessionId, grantId, deviceId: target }));
      } else if (url.pathname === '/revoke') {
        if (url.searchParams.get('grantId') !== grantId) throw new Error('fixture grant mismatch');
        await b.command('revoke-grant', { pairingId: url.searchParams.get('pairingId'), grantId });
        res.end('{}');
      } else { res.writeHead(404); res.end('{}'); }
    } catch { res.writeHead(500); res.end('{}'); }
  });
  try {
    await new Promise<void>(resolve => model.listen(0, '127.0.0.1', resolve));
    const provider = await b.post('/api/v1/model-providers?scope=own', { providerKey: 'native-peer-model', name: 'Native isolated model', baseUrl: `http://127.0.0.1:${(model.address() as { port: number }).port}/v1`, apiKey: 'isolated' });
    expect(provider.statusCode).toBe(201);
    const catalog = await b.post('/api/v1/models?scope=own', { providerId: provider.json().data.id, modelId: 'native-peer-model', name: 'Native isolated model', upstreamModelId: 'fixture', protocol: 'openai.chat' });
    expect(catalog.statusCode).toBe(201);
    await b.post('/api/self/v1/models/default', { defaultModelId: catalog.json().data.id });
    const row = (await b.runtime.runtime.context.sqliteDatabase.query('SELECT a.owner_user_id,u.tenant_id FROM identity_accounts a JOIN identity_users u ON u.id=a.owner_user_id WHERE a.id=?', [b.accountId])).rows[0]!;
    await b.runtime.runtime.context.personalLocalSessions.store.createSession({ sessionId, tenantId: String(row.tenant_id), workspaceId: configSchema.parse({}).runtime.workspaceId, ownerType: 'human', ownerId: String(row.owner_user_id), title: 'Native remote session', now: new Date() });
    await new Promise<void>(resolve => fixture.listen(0, '127.0.0.1', resolve));
    const adb = join(process.env.ANDROID_HOME!, 'platform-tools', 'adb');
    const result = await promisify(execFile)(adb, ['-s', process.env.KEECO_ANDROID_PEER_SERIAL!, 'shell', 'am', 'instrument', '-w', '-e', 'peerFixtureOrigin', `http://10.0.2.2:${(fixture.address() as { port: number }).port}`, '-e', 'class', 'ac.cn.tlaic.keeco.trusted.PeerSessionInstrumentedTest', 'ac.cn.tlaic.keeco.test/androidx.test.runner.AndroidJUnitRunner'], { timeout: 120000 });
    expect(result.stdout, result.stdout + result.stderr).toContain('OK (1 test)');
    expect(calls).toBe(1);
    const inputs = (await b.runtime.runtime.context.sqliteDatabase.query('SELECT session_id,authority_ceiling FROM session_inputs')).rows;
    expect(inputs).toHaveLength(1);
    expect(inputs[0]?.session_id).toBe(sessionId);
    expect(JSON.parse(String(inputs[0]?.authority_ceiling)).peerAccess.grantId).toBe(grantId);
  } finally {
    fixture.closeAllConnections(); model.closeAllConnections();
    await Promise.all([new Promise<void>(resolve => fixture.close(() => resolve())), new Promise<void>(resolve => model.close(() => resolve()))]);
    await b.close(); await rm(root, { recursive: true, force: true });
  }
}, 150000);
