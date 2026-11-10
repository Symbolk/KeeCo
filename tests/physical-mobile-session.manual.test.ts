import { acceptancePath } from '../scripts/acceptance/acceptance-location.mjs';
import { it, expect } from 'vitest';
import { mkdtemp, mkdir, writeFile, rm, access } from 'node:fs/promises';
import { tmpdir, networkInterfaces } from 'node:os';
import { join } from 'node:path';
import { createRequire } from 'node:module';
import { newEntityId } from '@keeco/ids';
import { configSchema } from '@keeco/config';
import { createIsolatedPeerHost } from './helpers/peer-host.js';
import { openConnectedCodingModel } from '../scripts/acceptance/connected-coding-model.js';

/** Explicit, attended acceptance only. Grants access solely to this disposable session. */
it.skipIf(process.env.KEECO_PHYSICAL_MOBILE_MANUAL !== '1')(
  'attended phone UI uses an isolated desktop session and real model',
  async () => {
    const output =
      process.env.KEECO_ACCEPTANCE_OUTPUT ??
      join(process.cwd(), '.local/eight-device-acceptance/manual');
    await mkdir(output, { recursive: true });
    await rm(join(output, 'stop'), { force: true });
    const root = await mkdtemp(join(tmpdir(), 'keeco-physical-mobile-'));
    const native = Object.entries(networkInterfaces())
      .flatMap(([interfaceName, addresses]) =>
        (addresses ?? [])
          .filter((a) => a.family === 'IPv4' && !a.internal && a.cidr)
          .map((a) => ({
            interfaceName,
            address: a.address,
            family: 'IPv4' as const,
            cidr: a.cidr!,
            internal: false,
            discoveryAvailable: false
          }))
      )
      .find((a) => a.address === process.env.KEECO_PEER_ADDRESS);
    if (!native) throw new Error('Set KEECO_PEER_ADDRESS to the Mac Wi-Fi IPv4 address');
    const host = await createIsolatedPeerHost(root, 'manual-desktop', native);
    let model: Awaited<ReturnType<typeof openConnectedCodingModel>> | undefined;
    const grants = new Map<string, string>();
    const sessionId = newEntityId();
    const report: Record<string, unknown> = {
      passed: false,
      cleaned: false,
      sessionId,
      devices: []
    };
    const require = createRequire(import.meta.url);
    const { QrCode, Ecc } = require('@rc-component/qrcode/lib/libs/qrcodegen.js');
    const { PNG } = require('pngjs');
    async function invitation() {
      const invite = await host.command<{ code: string; expiresAt: string }>('invite');
      const qr = QrCode.encodeText(`keeco-peer:${invite.code}`, Ecc.LOW);
      const scale = 4,
        border = 4,
        size = (qr.size + border * 2) * scale;
      const png = new PNG({ width: size, height: size });
      for (let y = 0; y < size; y++)
        for (let x = 0; x < size; x++) {
          const dark = qr.getModule(Math.floor(x / scale) - border, Math.floor(y / scale) - border);
          const offset = (y * size + x) * 4;
          png.data[offset] = png.data[offset + 1] = png.data[offset + 2] = dark ? 0 : 255;
          png.data[offset + 3] = 255;
        }
      await writeFile(join(output, 'pairing.png'), PNG.sync.write(png), { mode: 0o600 });
      console.log('Manual pairing QR ready; expires:', invite.expiresAt);
    }
    try {
      await host.command('configure', {
        label: process.env.KEECO_ACCEPTANCE_DEVICE_LABEL ?? 'Mac Studio 验收',
        interfaceName: native.interfaceName,
        address: native.address,
        port: 0,
        enabled: true
      });
      model = await openConnectedCodingModel(
        acceptancePath(),
        process.env.KEECO_ACCEPTANCE_MODEL ?? 'sophnet/qwen3.7-max'
      );
      const provider = await host.post('/api/v1/model-providers?scope=own', {
        providerKey: 'physical-model',
        name: '验收模型',
        baseUrl: model.baseUrl,
        apiKey: model.apiKey
      });
      expect(provider.statusCode).toBe(201);
      const catalog = await host.post('/api/v1/models?scope=own', {
        providerId: provider.json().data.id,
        modelId: 'physical-model',
        name: '验收模型',
        upstreamModelId: model.model.modelId,
        protocol: 'openai.chat'
      });
      expect(catalog.statusCode).toBe(201);
      await host.post('/api/self/v1/models/default', { defaultModelId: catalog.json().data.id });
      const row = (
        await host.runtime.runtime.context.sqliteDatabase.query(
          'SELECT a.owner_user_id,u.tenant_id FROM identity_accounts a JOIN identity_users u ON u.id=a.owner_user_id WHERE a.id=?',
          [host.accountId]
        )
      ).rows[0]!;
      await host.runtime.runtime.context.personalLocalSessions.store.createSession({
        sessionId,
        tenantId: String(row.tenant_id),
        workspaceId: configSchema.parse({}).runtime.workspaceId,
        ownerType: 'human',
        ownerId: String(row.owner_user_id),
        title: '手机委派电脑实机验收',
        now: new Date()
      });
      await invitation();
      const deadline = Date.now() + 15 * 60_000;
      let previousCalls = 0;
      while (Date.now() < deadline) {
        if (
          await access(join(output, 'stop')).then(
            () => true,
            () => false
          )
        )
          break;
        const state = await host.status();
        for (const pair of state.pairs) {
          if (pair.state !== 'pending' || grants.has(pair.id)) continue;
          await host.command('decide', { pairingId: pair.id, approve: true });
          const grant = await host.command<{ id: string }>('grant', {
            pairingId: pair.id,
            resourceId: state.device!.deviceId,
            action: 'session.access',
            session: { sessionIds: [sessionId], actions: ['read', 'input.submit'] },
            purpose: '用户在场的手机实机验收，仅此临时会话',
            ttlSeconds: 900
          });
          grants.set(pair.id, grant.id);
          console.log('Isolated session granted to paired device:', pair.label);
          await invitation();
        }
        if (model.calls.length !== previousCalls) {
          previousCalls = model.calls.length;
          console.log('Actual model calls:', previousCalls);
        }
        report.devices = state.pairs.map((p) => ({
          label: p.label,
          state: p.state,
          sessionGranted: grants.has(p.id)
        }));
        report.calls = model.calls.map((c) => ({
          status: c.status,
          billingReceipts: c.billingReceipts,
          streamedTextCharacters: c.streamedTextCharacters,
          streamedReasoningCharacters: c.streamedReasoningCharacters
        }));
        report.inputs = (
          await host.runtime.runtime.context.sqliteDatabase.query(
            'SELECT session_id,authority_ceiling FROM session_inputs'
          )
        ).rows.map((r) => ({
          sessionId: r.session_id,
          peerBound: Boolean(JSON.parse(String(r.authority_ceiling)).peerAccess)
        }));
        await writeFile(join(output, 'report.json'), JSON.stringify(report, null, 2));
        await new Promise((resolve) => setTimeout(resolve, 1000));
      }
      report.passed = model.calls.some((c) => c.status === 'succeeded' && c.billingReceipts === 1);
    } finally {
      await host.close();
      await model?.close();
      await rm(root, { recursive: true, force: true });
      await rm(join(output, 'pairing.png'), { force: true });
      report.cleaned = true;
      await writeFile(join(output, 'report.json'), JSON.stringify(report, null, 2));
    }
    expect(report.passed, 'No actual model execution was completed from the phone UI').toBe(true);
  },
  16 * 60_000
);
