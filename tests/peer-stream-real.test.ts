import { acceptancePath } from '../scripts/acceptance/acceptance-location.mjs';
import { it, expect } from 'vitest';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createRequire } from 'node:module';
import { chromium, type Browser, type Page } from 'playwright';
import type { ViteDevServer } from 'vite';
import { configSchema } from '@keeco/config';
import { newEntityId } from '@keeco/ids';
import { createIsolatedPeerHost } from './helpers/peer-host.js';
import { openConnectedCodingModel } from '../scripts/acceptance/connected-coding-model.js';
import { allocateLoopbackPort } from '../apps/desktop/src/config-bootstrap.js';

// Actual model, gateway authorization and receipt; two isolated TLS peers.
// This measures transport timing, and is not a physical-device/UI acceptance.
it.skipIf(process.env.KEECO_REAL_PEER_STREAM !== '1')(
  'delivers remote previews before the real answer is committed',
  async () => {
    const root = await mkdtemp(join(tmpdir(), 'keeco-real-peer-stream-'));
    const hosts: Awaited<ReturnType<typeof createIsolatedPeerHost>>[] = [];
    let model: Awaited<ReturnType<typeof openConnectedCodingModel>> | undefined;
    let vite: ViteDevServer | undefined, browser: Browser | undefined, pageUi: Page | undefined;
    const report: Record<string, unknown> = { passed: false, cleaned: false, samples: [] };
    const output = join(process.cwd(), '.local/eight-device-acceptance/peer-stream-real.json');
    try {
      console.info('real peer stream: preparing isolated hosts');
      if (process.env.KEECO_REAL_PEER_UI === '1') {
        const require = createRequire(join(process.cwd(), 'src/client/package.json'));
        const { createServer } = await import(require.resolve('vite'));
        vite = await createServer({
          root: join(process.cwd(), 'src/client'),
          configFile: join(process.cwd(), 'src/client/vite.config.ts'),
          cacheDir: join(root, 'vite'),
          server: {
            host: '127.0.0.1',
            port: await allocateLoopbackPort(),
            strictPort: false,
            hmr: false,
            watch: null
          }
        });
        await vite!.listen();
      }
      const phone = await createIsolatedPeerHost(
        root,
        'phone',
        undefined,
        vite?.resolvedUrls?.local[0]?.replace(/\/$/, '')
      );
      hosts.push(phone);
      const desktop = await createIsolatedPeerHost(root, 'desktop');
      hosts.push(desktop);
      model = await openConnectedCodingModel(
        acceptancePath(),
        process.env.KEECO_ACCEPTANCE_MODEL ?? 'sophnet/qwen3.7-max'
      );
      const provider = await desktop.post('/api/v1/model-providers?scope=own', {
        providerKey: 'real-stream',
        name: '验收模型',
        baseUrl: model.baseUrl,
        apiKey: model.apiKey
      });
      expect(provider.statusCode).toBe(201);
      const catalog = await desktop.post('/api/v1/models?scope=own', {
        providerId: provider.json().data.id,
        modelId: 'real-stream',
        name: '验收模型',
        upstreamModelId: model.model.modelId,
        protocol: 'openai.chat'
      });
      expect(catalog.statusCode).toBe(201);
      expect(
        (
          await desktop.post('/api/self/v1/models/default', {
            defaultModelId: catalog.json().data.id
          })
        ).statusCode
      ).toBe(200);
      const owner = desktop.owner;
      const sessionId = newEntityId();
      await desktop.runtime.runtime.context.personalLocalSessions.store.createSession({
        sessionId,
        tenantId: owner.tenantId,
        workspaceId: configSchema.parse({}).runtime.workspaceId,
        ownerType: 'human',
        ownerId: owner.userId,
        title: '流式时间顺序验收',
        now: new Date()
      });
      const invitation = await desktop.command<{ code: string }>('invite');
      const { pairingId } = await phone.command<{ pairingId: string }>('join', {
        code: invitation.code
      });
      await desktop.command('decide', { pairingId, approve: true });
      await phone.command('sync', { pairingId });
      const pair = await phone.service.trust.owned(phone.token, pairingId);
      const grant = await desktop.command<{ id: string }>('grant', {
        pairingId,
        resourceId: pair.peerDeviceId,
        action: 'session.access',
        session: { sessionIds: [sessionId], actions: ['read', 'input.submit'] },
        purpose: '流式时间顺序验收',
        ttlSeconds: 900
      });
      const request = async (path: string, query: Record<string, string> = {}, body?: unknown) => {
        const result = await phone.post('/api/v1/connectors/devices/lan/sessions-request', {
          version: 1,
          pairingId,
          grantId: grant.id,
          targetDeviceId: pair.peerDeviceId,
          sessionId,
          path,
          method: body === undefined ? 'GET' : 'POST',
          query,
          ...(body === undefined ? {} : { body })
        });
        expect(result.statusCode, result.body).toBe(200);
        expect(result.json().status, result.body).toBeLessThan(300);
        return result.json().body;
      };
      let page = await request(`/api/v1/sessions/${sessionId}/events`, {
        from: 'head',
        previewSeq: '0'
      });
      let seq = page.nextPreviewSeq;
      if (vite) {
        console.info('real peer stream: opening shared remote session UI');
        browser = await chromium.launch();
        const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
        const origin = `http://127.0.0.1:${phone.runtime.port}`;
        await context.addCookies([
          { name: 'isolated_peer_tasks_phone', value: phone.token, url: origin }
        ]);
        pageUi = await context.newPage();
        report.pageErrors = [];
        pageUi.on('pageerror', (error) => (report.pageErrors as string[]).push(error.message));
        const query = new URLSearchParams({
          device: pair.peerDeviceId,
          pairing: pairingId,
          grant: grant.id
        });
        await pageUi.goto(`${origin}/session/${sessionId}?${query}`, {
          waitUntil: 'domcontentloaded'
        });
        await pageUi.locator('.sess-timeline-frame').waitFor({ timeout: 60_000 });
        await pageUi
          .locator('.ant-modal-close')
          .click({ timeout: 1000 })
          .catch(() => {});
      }
      const draft = await request('/api/v1/session-drafts', {}, {});
      console.info('real peer stream: submitting actual model request');
      const start = performance.now();
      await request(
        '/api/v1/session-inputs',
        {},
        {
          submissionToken: draft.submissionToken,
          sessionId,
          kind: 'advance',
          text: '请写一篇约 800 字的中文短文，解释海洋潮汐的成因和影响，不要调用工具。',
          attachmentVersionIds: []
        }
      );
      let beforeFinal = false,
        finished = false,
        uiBeforeFinal = false;
      while (performance.now() - start < 180_000) {
        page = await request(`/api/v1/sessions/${sessionId}/events`, {
          cursor: page.cursor,
          previewSeq: String(seq)
        });
        seq = page.nextPreviewSeq;
        // UI mode shares the peer's request budget with the real browser.
        const items = pageUi
          ? (
              await desktop.runtime.app.inject({
                method: 'GET',
                url: `/api/v1/sessions/${sessionId}/items`,
                headers: desktop.headers
              })
            ).json()
          : await request(`/api/v1/sessions/${sessionId}/items`);
        finished = JSON.stringify(items).includes('agent_message');
        const textFrames = (page.previews ?? []).filter(
          (p: { frame: { delta?: string; contentKind?: string } }) =>
            p.frame.delta && (!p.frame.contentKind || p.frame.contentKind === 'text')
        ).length;
        if (textFrames && !finished) beforeFinal = true;
        const uiTextLength = pageUi
          ? await pageUi
              .locator('.sess-message[data-role="agent"] .sess-message-bubble')
              .allTextContents()
              .then((texts) => texts.join('').length)
          : undefined;
        if (uiTextLength && uiTextLength > 30 && !finished) {
          if (!uiBeforeFinal)
            await pageUi!.screenshot({
              path: join(
                process.cwd(),
                '.local/eight-device-acceptance/peer-stream-before-final.png'
              )
            });
          uiBeforeFinal = true;
        }
        (report.samples as unknown[]).push({
          ms: Math.round(performance.now() - start),
          previews: (page.previews ?? []).length,
          textFrames,
          uiTextLength,
          finished,
          upstreamStatus: model.calls.at(-1)?.status
        });
        if (finished) break;
        await new Promise((resolve) => setTimeout(resolve, 750));
      }
      report.beforeFinal = beforeFinal;
      report.finished = finished;
      report.uiBeforeFinal = uiBeforeFinal;
      const growingUi = new Set(
        (report.samples as { uiTextLength?: number; finished: boolean; upstreamStatus?: string }[])
          .filter(
            (sample) =>
              !sample.finished &&
              sample.upstreamStatus === 'pending' &&
              (sample.uiTextLength ?? 0) > 30
          )
          .map((sample) => sample.uiTextLength)
      );
      report.uiGrowthSamplesDuringModel = growingUi.size;
      expect(finished).toBe(true);
      expect(beforeFinal, 'No text preview arrived before the committed answer').toBe(true);
      if (pageUi) {
        expect(uiBeforeFinal, 'Remote UI did not paint text before the committed answer').toBe(
          true
        );
        expect(
          growingUi.size,
          'Remote UI must grow while the real model is still generating'
        ).toBeGreaterThan(1);
      }
      expect(model.calls[0]?.billingReceipts).toBe(1);
      report.passed = true;
    } finally {
      report.calls = model?.calls;
      if (pageUi)
        await pageUi
          .screenshot({
            path: join(process.cwd(), '.local/eight-device-acceptance/peer-stream-ui-final.png'),
            timeout: 5000
          })
          .catch(() => {});
      await browser?.close();
      for (const host of hosts.reverse()) await host.close();
      await model?.close();
      await vite?.close();
      await rm(root, { recursive: true, force: true });
      report.cleaned = true;
      await mkdir(join(process.cwd(), '.local/eight-device-acceptance'), { recursive: true });
      await writeFile(output, JSON.stringify(report, null, 2));
    }
  },
  240_000
);
