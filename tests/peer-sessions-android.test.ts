import { acceptancePath } from '../scripts/acceptance/acceptance-location.mjs';
import { it, expect } from 'vitest';
import { randomBytes, timingSafeEqual } from 'node:crypto';
import { openConnectedCodingModel } from '../scripts/acceptance/connected-coding-model.js';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir, networkInterfaces } from 'node:os';
import { join } from 'node:path';
import { createServer } from 'node:http';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { configSchema } from '@keeco/config';
import { newEntityId } from '@keeco/ids';
import { createIsolatedPeerHost } from './helpers/peer-host.js';

it.skipIf(!process.env.KEECO_ANDROID_PEER_SERIAL)(
  'Android trusted runtime continues the independent desktop session over pinned TLS',
  async () => {
    const root = await mkdtemp(join(tmpdir(), 'keeco-peer-android-'));
    const physical = !process.env.KEECO_ANDROID_PEER_SERIAL!.startsWith('emulator-');
    const controlToken = randomBytes(32).toString('hex');
    const native = Object.entries(networkInterfaces())
      .flatMap(([interfaceName, addresses]) =>
        (addresses ?? [])
          .filter((address) => address.family === 'IPv4' && !address.internal && address.cidr)
          .map((address) => ({
            interfaceName,
            address: address.address,
            family: 'IPv4' as const,
            cidr: address.cidr!,
            internal: false,
            discoveryAvailable: false
          }))
      )
      .find(
        (address) =>
          address.address === process.env.KEECO_PEER_ADDRESS ||
          (!process.env.KEECO_PEER_ADDRESS && address.interfaceName === 'en0')
      );
    if (physical && !native)
      throw new Error('Select a real LAN address for the physical Android device');
    const b = await createIsolatedPeerHost(root, 'desktop', physical ? native : undefined);
    let realModel: Awaited<ReturnType<typeof openConnectedCodingModel>> | undefined;
    let grantId: string | undefined;
    const sessionId = newEntityId();
    const target = (await b.status()).device!.deviceId;
    const fixture = createServer(async (req, res) => {
      try {
        const supplied = Buffer.from(req.headers.authorization ?? '');
        const expected = Buffer.from(`Bearer ${controlToken}`);
        if (supplied.length !== expected.length || !timingSafeEqual(supplied, expected)) {
          res.writeHead(401);
          res.end('{}');
          return;
        }
        const url = new URL(req.url!, 'http://127.0.0.1');
        res.setHeader('content-type', 'application/json');
        if (url.pathname === '/invitation') {
          const invitation = await b.command<{ code: string }>('invite');
          const wire = JSON.parse(Buffer.from(invitation.code, 'base64url').toString());
          // Android emulator's documented host alias reaches this isolated loopback listener.
          if (!physical) wire.endpoint = wire.endpoint.replace('127.0.0.1', '10.0.2.2');
          res.end(
            JSON.stringify({
              code: Buffer.from(JSON.stringify(wire)).toString('base64url'),
              accountId: b.accountId
            })
          );
        } else if (url.pathname === '/grant') {
          const pairingId = url.searchParams.get('pairingId')!;
          await b.command('decide', { pairingId, approve: true });
          const grant = await b.command<{ id: string }>('grant', {
            pairingId,
            resourceId: target,
            action: 'session.access',
            session: { sessionIds: [sessionId], actions: ['read', 'input.submit'] },
            purpose: 'native session access',
            ttlSeconds: 3600
          });
          grantId = grant.id;
          res.end(JSON.stringify({ sessionId, grantId, deviceId: target }));
        } else if (url.pathname === '/revoke') {
          if (url.searchParams.get('grantId') !== grantId)
            throw new Error('fixture grant mismatch');
          await b.command('revoke-grant', {
            pairingId: url.searchParams.get('pairingId'),
            grantId
          });
          res.end('{}');
        } else {
          res.writeHead(404);
          res.end('{}');
        }
      } catch {
        res.writeHead(500);
        res.end('{}');
      }
    });
    try {
      realModel = await openConnectedCodingModel(
        acceptancePath(),
        process.env.KEECO_ACCEPTANCE_MODEL ?? 'sophnet/qwen3.7-max'
      );
      const provider = await b.post('/api/v1/model-providers?scope=own', {
        providerKey: 'native-peer-model',
        name: 'Native isolated model',
        baseUrl: realModel.baseUrl,
        apiKey: realModel.apiKey
      });
      expect(provider.statusCode).toBe(201);
      const catalog = await b.post('/api/v1/models?scope=own', {
        providerId: provider.json().data.id,
        modelId: 'native-peer-model',
        name: 'Native isolated model',
        upstreamModelId: realModel.model.modelId,
        protocol: 'openai.chat'
      });
      expect(catalog.statusCode).toBe(201);
      await b.post('/api/self/v1/models/default', { defaultModelId: catalog.json().data.id });
      const owner = b.owner;
      await b.runtime.runtime.context.personalLocalSessions.store.createSession({
        sessionId,
        tenantId: owner.tenantId,
        workspaceId: configSchema.parse({}).runtime.workspaceId,
        ownerType: 'human',
        ownerId: owner.userId,
        title: 'Native remote session',
        now: new Date()
      });
      await new Promise<void>((resolve) =>
        fixture.listen(0, physical ? native!.address : '127.0.0.1', resolve)
      );
      const adb = join(process.env.ANDROID_HOME!, 'platform-tools', 'adb');
      const result = await promisify(execFile)(
        adb,
        [
          '-s',
          process.env.KEECO_ANDROID_PEER_SERIAL!,
          'shell',
          'am',
          'instrument',
          '-w',
          '-e',
          'peerFixtureOrigin',
          `http://${physical ? native!.address : '10.0.2.2'}:${(fixture.address() as { port: number }).port}`,
          '-e',
          'peerControlToken',
          controlToken,
          '-e',
          'class',
          'ac.cn.tlaic.keeco.trusted.PeerSessionInstrumentedTest',
          `${process.env.KEECO_ANDROID_PEER_TEST_PACKAGE ?? 'ac.cn.tlaic.keeco.test'}/androidx.test.runner.AndroidJUnitRunner`
        ],
        { timeout: 240000 }
      );
      expect(result.stdout, result.stdout + result.stderr).toContain('OK (1 test)');
      expect(realModel.calls).toHaveLength(1);
      expect(realModel.calls[0]?.status).toBe('succeeded');
      expect(realModel.calls[0]?.billingReceipts).toBe(1);
      const inputs = (
        await b.runtime.runtime.context.sqliteDatabase.query(
          'SELECT session_id,authority_ceiling FROM session_inputs'
        )
      ).rows;
      expect(inputs).toHaveLength(1);
      expect(inputs[0]?.session_id).toBe(sessionId);
      expect(JSON.parse(String(inputs[0]?.authority_ceiling)).peerAccess.grantId).toBe(grantId);
    } finally {
      fixture.closeAllConnections();
      await Promise.all([new Promise<void>((resolve) => fixture.close(() => resolve()))]);
      await b.close();
      await realModel?.close();
      await rm(root, { recursive: true, force: true });
    }
  },
  300000
);
