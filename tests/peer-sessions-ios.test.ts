import { it, expect } from 'vitest';
import { mkdtemp, rm, readdir, writeFile } from 'node:fs/promises';
import { tmpdir, networkInterfaces } from 'node:os';
import { join } from 'node:path';
import { createServer } from 'node:http';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { configSchema } from '@keeco/config';
import { newEntityId } from '@keeco/ids';
import { createIsolatedPeerHost } from './helpers/peer-host.js';

it.skipIf(!process.env.KEECO_IOS_PEER_SIMULATOR)(
  'iOS trusted runtime continues the independent desktop session over pinned TLS',
  async () => {
    const root = await mkdtemp(join(tmpdir(), 'keeco-peer-ios-'));
    const native = Object.entries(networkInterfaces()).flatMap(([interfaceName, addresses]) =>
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
    )[0];
    if (!native)
      throw new Error('A real IPv4 interface is required for the isolated simulator LAN test');
    const b = await createIsolatedPeerHost(root, 'desktop', native);
    let calls = 0;
    const model = createServer(async (req, res) => {
      const chunks: Buffer[] = [];
      for await (const chunk of req) chunks.push(Buffer.from(chunk));
      const body = JSON.parse(Buffer.concat(chunks).toString());
      if (!body.stream) {
        res.end(
          JSON.stringify({
            choices: [
              {
                message: { role: 'assistant', content: 'Native remote session' },
                finish_reason: 'stop'
              }
            ]
          })
        );
        return;
      }
      calls++;
      res.writeHead(200, { 'content-type': 'text/event-stream' });
      res.end(
        `data: ${JSON.stringify({ choices: [{ index: 0, delta: { role: 'assistant', content: 'Native remote answer' }, finish_reason: null }] })}\n\ndata: ${JSON.stringify({ choices: [{ index: 0, delta: {}, finish_reason: 'stop' }] })}\n\ndata: [DONE]\n\n`
      );
    });
    let grantId: string | undefined;
    const sessionId = newEntityId();
    const target = (await b.status()).device!.deviceId;
    const fixture = createServer(async (req, res) => {
      try {
        const url = new URL(req.url!, 'http://127.0.0.1');
        res.setHeader('content-type', 'application/json');
        if (url.pathname === '/network') {
          res.end(JSON.stringify({ address: native.address }));
        } else if (url.pathname === '/invitation') {
          const invitation = await b.command<{ code: string }>('invite');
          const wire = JSON.parse(Buffer.from(invitation.code, 'base64url').toString());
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
      await new Promise<void>((resolve) => model.listen(0, '127.0.0.1', resolve));
      const provider = await b.post('/api/v1/model-providers?scope=own', {
        providerKey: 'native-peer-model',
        name: 'Native isolated model',
        baseUrl: `http://127.0.0.1:${(model.address() as { port: number }).port}/v1`,
        apiKey: 'isolated'
      });
      expect(provider.statusCode).toBe(201);
      const catalog = await b.post('/api/v1/models?scope=own', {
        providerId: provider.json().data.id,
        modelId: 'native-peer-model',
        name: 'Native isolated model',
        upstreamModelId: 'fixture',
        protocol: 'openai.chat'
      });
      expect(catalog.statusCode).toBe(201);
      await b.post('/api/self/v1/models/default', { defaultModelId: catalog.json().data.id });
      const row = (
        await b.runtime.runtime.context.sqliteDatabase.query(
          'SELECT a.owner_user_id,u.tenant_id FROM identity_accounts a JOIN identity_users u ON u.id=a.owner_user_id WHERE a.id=?',
          [b.accountId]
        )
      ).rows[0]!;
      await b.runtime.runtime.context.personalLocalSessions.store.createSession({
        sessionId,
        tenantId: String(row.tenant_id),
        workspaceId: configSchema.parse({}).runtime.workspaceId,
        ownerType: 'human',
        ownerId: String(row.owner_user_id),
        title: 'Native remote session',
        now: new Date()
      });
      await new Promise<void>((resolve) => fixture.listen(0, '127.0.0.1', resolve));
      const products = join(process.cwd(), '.local/peer-ios-derived/Build/Products');
      const original = (await readdir(products)).find(
        (name) => name.startsWith('App_') && name.endsWith('.xctestrun')
      );
      if (!original)
        throw new Error('build-for-testing must prepare the current isolated iOS carrier first');
      const converted = await promisify(execFile)('plutil', [
        '-convert',
        'json',
        '-o',
        '-',
        join(products, original)
      ]);
      const plan = JSON.parse(converted.stdout);
      const testPlan = join(products, `peer-session-${newEntityId()}.xctestrun`);
      for (const target of plan.TestConfigurations.flatMap(
        (configuration: { TestTargets: Record<string, unknown>[] }) => configuration.TestTargets
      ) as Record<string, unknown>[]) {
        if (target && typeof target === 'object' && target.TestBundlePath) {
          target.EnvironmentVariables = {
            ...(target.EnvironmentVariables as object),
            KEECO_PEER_FIXTURE_ORIGIN: `http://127.0.0.1:${(fixture.address() as { port: number }).port}`
          };
        }
      }
      await writeFile(testPlan, JSON.stringify(plan));
      try {
        await promisify(execFile)('plutil', ['-convert', 'xml1', testPlan]);
        const result = await promisify(execFile)(
          'xcodebuild',
          [
            'test-without-building',
            '-xctestrun',
            testPlan,
            '-destination',
            `platform=iOS Simulator,id=${process.env.KEECO_IOS_PEER_SIMULATOR}`,
            '-only-testing:AppTests/KeePeerSessionTests'
          ],
          {
            timeout: 150000,
            maxBuffer: 4 * 1024 * 1024,
            env: { ...process.env, DEVELOPER_DIR: '/Applications/Xcode.app/Contents/Developer' }
          }
        );
        await writeFile(
          join(process.cwd(), '.local/peer-ios-session-native.log'),
          result.stdout + result.stderr
        );
        expect(result.stdout, result.stdout + result.stderr).toContain(
          'Executed 1 test, with 0 failures'
        );
        expect(result.stdout).not.toContain('skipped');
      } catch (error) {
        const output = error as { stdout?: string; stderr?: string };
        await writeFile(
          join(process.cwd(), '.local/peer-ios-session-native.log'),
          (output.stdout ?? '') + (output.stderr ?? '')
        );
        throw error;
      } finally {
        await rm(testPlan, { force: true });
      }
      expect(calls).toBe(1);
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
      model.closeAllConnections();
      await Promise.all([
        new Promise<void>((resolve) => fixture.close(() => resolve())),
        new Promise<void>((resolve) => model.close(() => resolve()))
      ]);
      await b.close();
      await rm(root, { recursive: true, force: true });
    }
  },
  180000
);
