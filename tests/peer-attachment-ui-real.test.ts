import { randomInt } from 'node:crypto';
import { it, expect } from 'vitest';
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir, homedir } from 'node:os';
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
// This exercises the shared browser UI, not a physical phone.
it.skipIf(process.env.KEECO_REAL_PEER_ATTACHMENT !== '1')(
  'uploads, restores, previews and submits a remote attachment through the shared UI',
  async () => {
    const root = await mkdtemp(join(tmpdir(), 'keeco-real-peer-attachment-'));
    const hosts: Awaited<ReturnType<typeof createIsolatedPeerHost>>[] = [];
    let model: Awaited<ReturnType<typeof openConnectedCodingModel>> | undefined;
    let vite: ViteDevServer | undefined, browser: Browser | undefined, pageUi: Page | undefined;
    const report: Record<string, unknown> = { passed: false, cleaned: false, samples: [] };
    const approvalWait = process.env.KEECO_REAL_PEER_APPROVAL_WAIT === '1';
    const output = join(
      process.cwd(),
      `.local/eight-device-acceptance/${approvalWait ? 'peer-approval-wait-real' : 'peer-attachment-ui-real'}.json`
    );
    try {
      console.info('real peer attachment: preparing isolated hosts');
      if (process.env.KEECO_REAL_PEER_ATTACHMENT === '1') {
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
        join(homedir(), '.keeco-dev'),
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
      const owner = (
        await desktop.runtime.runtime.context.sqliteDatabase.query(
          'SELECT u.tenant_id,a.owner_user_id FROM identity_accounts a JOIN identity_users u ON u.id=a.owner_user_id WHERE a.id=?',
          [desktop.accountId]
        )
      ).rows[0]!;
      const sessionId = newEntityId();
      await desktop.runtime.runtime.context.personalLocalSessions.store.createSession({
        sessionId,
        tenantId: String(owner.tenant_id),
        workspaceId: configSchema.parse({}).runtime.workspaceId,
        ownerType: 'human',
        ownerId: String(owner.owner_user_id),
        title: '远端附件验收',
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
        session: {
          sessionIds: [sessionId],
          actions: ['read', 'input.submit', 'attachment.submit']
        },
        purpose: '远端附件验收',
        ttlSeconds: 900
      });
      browser = await chromium.launch();
      const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
      const origin = `http://127.0.0.1:${phone.runtime.port}`;
      await context.addCookies([
        { name: 'isolated_peer_tasks_phone', value: phone.token, url: origin }
      ]);
      pageUi = await context.newPage();
      report.pageErrors = [];
      const uploadRequestBytes: number[] = [];
      pageUi.on('request', (request) => {
        if (!request.url().endsWith('/lan/sessions-request')) return;
        const raw = request.postData();
        if (raw && JSON.parse(raw).path?.endsWith('/attachments/append'))
          uploadRequestBytes.push(Buffer.byteLength(raw));
      });
      pageUi.on('pageerror', (error) => (report.pageErrors as string[]).push(error.message));
      const query = new URLSearchParams({
        device: pair.peerDeviceId,
        pairing: pairingId,
        grant: grant.id
      });
      await pageUi.goto(`${origin}/session/${sessionId}?${query}`, {
        waitUntil: 'domcontentloaded'
      });
      await pageUi.locator('.sess-timeline-frame').waitFor({ timeout: 60000 });
      await pageUi
        .locator('.ant-modal-close')
        .click({ timeout: 1000 })
        .catch(() => {});
      const waitForPreview = async () => {
        await expect
          .poll(
            async () =>
              pageUi!.locator('.file-preview-dialog').evaluateAll((dialogs) =>
                dialogs.some((dialog) => {
                  const rect = dialog.getBoundingClientRect();
                  if (
                    rect.width < 100 ||
                    rect.height < 100 ||
                    !dialog.contains(
                      document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2)
                    )
                  )
                    return false;
                  for (
                    let element: Element | null = dialog;
                    element;
                    element = element.parentElement
                  ) {
                    const style = getComputedStyle(element);
                    if (
                      style.opacity !== '1' ||
                      style.visibility !== 'visible' ||
                      style.animationName !== 'none'
                    )
                      return false;
                  }
                  return true;
                })
              ),
            { timeout: 10000 }
          )
          .toBe(true);
      };
      // A repository image exercises real encrypted byte transport and decoding;
      // this does not stand in for selecting a private photo on a physical phone.
      const composer = pageUi.getByRole('region', { name: '消息输入区', exact: true });
      await composer.locator('input[type=file]').setInputFiles({
        name: 'image.png',
        mimeType: 'image/png',
        buffer: await readFile('src/client/shared/assets/login-dawn-photo.png')
      });
      await pageUi.locator('.agent-home-attachment.is-ready').waitFor({ timeout: 30000 });
      await pageUi.getByRole('button', { name: '放大附件 image.png', exact: true }).click();
      await expect
        .poll(
          async () =>
            pageUi!
              .locator('.file-visual-canvas img')
              .evaluateAll((images) =>
                images.some(
                  (image) =>
                    image instanceof HTMLImageElement && image.complete && image.naturalWidth > 0
                )
              ),
          { timeout: 30000 }
        )
        .toBe(true);
      await pageUi.locator('.file-visual-canvas img').waitFor({ state: 'visible' });
      await waitForPreview();
      await pageUi.screenshot({ path: '.local/eight-device-acceptance/peer-attachment-image.png' });
      report.imagePreview = true;
      expect(uploadRequestBytes.length).toBeGreaterThan(1);
      expect(Math.max(...uploadRequestBytes) + 1024).toBeLessThan(256 * 1024);
      report.maximumUploadEnvelopeBytes = Math.max(...uploadRequestBytes) + 1024;
      await pageUi.locator('.ant-modal-close').click();
      await pageUi.getByRole('button', { name: '移除附件 image.png', exact: true }).click();
      const values = [randomInt(100, 999), randomInt(100, 999)];
      const expectedSum = values.reduce((a, b) => a + b, 0);
      await pageUi
        .getByRole('region', { name: '消息输入区', exact: true })
        .locator('input[type=file]')
        .setInputFiles({
          name: 'numbers.txt',
          mimeType: 'text/plain',
          buffer: Buffer.from(values.join(' + '))
        });
      await pageUi.locator('.agent-home-attachment.is-ready').waitFor({ timeout: 30000 });
      await pageUi.reload({ waitUntil: 'domcontentloaded' });
      await pageUi.locator('.agent-home-attachment.is-ready').waitFor({ timeout: 30000 });
      report.restored = true;
      await pageUi.getByRole('button', { name: '放大附件 numbers.txt', exact: true }).click();
      await expect
        .poll(async () => pageUi!.locator('.file-visual-text').textContent(), { timeout: 30000 })
        .toContain(values.join(' + '));
      await pageUi.locator('.file-visual-text').waitFor({ state: 'visible' });
      await waitForPreview();
      await pageUi.screenshot({
        path: '.local/eight-device-acceptance/peer-attachment-preview.png'
      });
      await pageUi.locator('.ant-modal-close').click();
      await pageUi
        .getByRole('region', { name: '消息输入区', exact: true })
        .locator('[role=textbox], textarea')
        .first()
        .fill(
          approvalWait
            ? '请调用 data.ingest 工具，将本次 numbers.txt 附件导入数据。不要只回复说明，调用需要审批时请等待我确认。'
            : '请直接根据上下文中的 numbers.txt 附件内容，回答其中两个整数的和，并简短说明计算过程。只需回答，不要调用工具，也不要导入数据。'
        );
      await pageUi
        .getByRole('region', { name: '消息输入区', exact: true })
        .getByRole('button', { name: '发送', exact: true })
        .click();
      if (approvalWait) {
        await expect
          .poll(async () => pageUi!.locator('.sess-header-main').textContent(), { timeout: 120000 })
          .toContain('请在远端设备确认');
        expect(await pageUi.locator('.sess-dock-page[data-kind=approval]').count()).toBe(0);
        const runs = (
          await desktop.runtime.runtime.context.sqliteDatabase.query(
            'SELECT status FROM agent_runs WHERE session_id=?',
            [sessionId]
          )
        ).rows;
        expect(runs.some((row) => row.status === 'succeeded')).toBe(false);
        expect(model.calls.length).toBeGreaterThan(0);
        expect(
          model.calls.every((call) => call.status === 'succeeded' && call.billingReceipts === 1)
        ).toBe(true);
        report.awaitingRemoteApproval = true;
        report.taskCompleted = false;
        report.passed = true;
        return;
      }
      await expect
        .poll(
          async () =>
            (
              await desktop.runtime.runtime.context.sqliteDatabase.query(
                'SELECT status FROM agent_runs WHERE session_id=?',
                [sessionId]
              )
            ).rows.some((row) => row.status === 'succeeded'),
          { timeout: 120000, interval: 1000 }
        )
        .toBe(true);
      await expect
        .poll(
          async () =>
            (
              await pageUi!
                .locator('.sess-message[data-role="agent"] .sess-message-bubble')
                .allTextContents()
            ).join(''),
          { timeout: 20000 }
        )
        .toContain(String(expectedSum));
      const inputs = (
        await desktop.runtime.runtime.context.sqliteDatabase.query(
          'SELECT attachment_version_ids,authority_ceiling FROM session_inputs WHERE session_id=?',
          [sessionId]
        )
      ).rows;
      expect(inputs).toHaveLength(1);
      expect(JSON.parse(String(inputs[0]!.attachment_version_ids))).toHaveLength(1);
      expect(JSON.parse(String(inputs[0]!.authority_ceiling)).peerAccess.grantId).toBe(grant.id);
      expect(await pageUi.locator('.agent-home-attachment').count()).toBe(0);
      report.correctAnswer = true;
      report.attachmentCount = 1;
      expect(
        model.calls.every((call) => call.status === 'succeeded' && call.billingReceipts === 1)
      ).toBe(true);
      report.passed = true;
    } finally {
      report.calls = model?.calls;
      if (pageUi)
        await pageUi
          .screenshot({
            path: join(
              process.cwd(),
              `.local/eight-device-acceptance/${approvalWait ? 'peer-approval-wait-real' : 'peer-attachment-ui-final'}.png`
            ),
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
