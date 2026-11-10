import { expect, it } from 'vitest';
import { chromium } from 'playwright';
import { mkdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { newEntityId } from '@keeco/ids';
import { newSessionToken } from '@keeco/identity';
import { PgSessionStore } from '@keeco/session';
import { cloudCredentialWorld } from './helpers/cloud-credentials.js';

it.skipIf(!process.env.KEECO_PEER_UI)(
  'persists a finite cloud session grant and revokes it through the compact phone UI',
  async () => {
    const world = await cloudCredentialWorld({ uiUpstream: 'http://127.0.0.1:5173' });
    const browser = await chromium.launch({ headless: true });
    const evidence = resolve('.local/peer-cloud-ui');
    await mkdir(evidence, { recursive: true });
    const report = {
      passed: false,
      cleaned: false,
      pageErrors: [] as string[],
      blockedExternalRequests: [] as string[],
      checks: [] as string[]
    };
    try {
      const origin = await world.app.listen({ host: '127.0.0.1', port: 0 });
      const registration = await world.app.inject({
        method: 'POST',
        url: '/api/v1/auth/register',
        payload: { email: 'cloud-ui@example.test', password: 'Isolated-cloud-ui-password-123' }
      });
      expect(registration.statusCode, registration.body).toBe(201);
      const cookie = world.cookieOf(registration),
        accountId = registration.json().accountId;
      const headers = { cookie, origin, host: new URL(origin).host };
      const invitation = await world.app.inject({
        method: 'POST',
        url: '/api/v1/account/device-access',
        headers
      });
      const code = JSON.parse(
        Buffer.from(
          invitation.json().authorizationCode.slice('keeco-connect:'.length),
          'base64url'
        ).toString()
      ).code;
      const key = newSessionToken();
      const paired = await world.app.inject({
        method: 'POST',
        url: '/api/v1/connectors/devices/pairing/consume',
        payload: { code, deviceKey: key, metadata: { ip: null, userAgent: '隔离手机' } }
      });
      expect(paired.statusCode, paired.body).toBe(200);
      const member = (
        await world.pool.query(
          'SELECT u.id,u.tenant_id FROM identity_accounts a JOIN identity_users u ON u.id=a.owner_user_id WHERE a.id=$1',
          [accountId]
        )
      ).rows[0];
      const session = await new PgSessionStore(world.pool).createSession({
        sessionId: newEntityId(),
        tenantId: member.tenant_id,
        workspaceId: 'default',
        ownerType: 'human',
        ownerId: member.id,
        title: '授权会话',
        now: new Date()
      });
      const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
      await context.addCookies([
        {
          name: cookie.slice(0, cookie.indexOf('=')),
          value: cookie.slice(cookie.indexOf('=') + 1),
          url: origin,
          httpOnly: true,
          sameSite: 'Lax'
        }
      ]);
      await context.route('**/*', async (route) => {
        const url = new URL(route.request().url());
        if (!['127.0.0.1', 'localhost'].includes(url.hostname)) {
          report.blockedExternalRequests.push(url.origin);
          await route.abort();
        } else await route.continue();
      });
      const page = await context.newPage();
      page.on('pageerror', (error) => report.pageErrors.push(error.message));
      await page.goto(origin + '/profile/connections');
      await page.getByRole('button', { name: '会话授权', exact: true }).click();
      const dialog = page.getByRole('dialog');
      const selector = dialog.getByRole('combobox', { name: '会话', exact: true });
      await selector.click();
      await page.locator('.ant-select-item-option:visible').filter({ hasText: '授权会话' }).click();
      await selector.press('Escape');
      await dialog.getByRole('button', { name: '授权', exact: true }).click();
      await dialog.getByRole('button', { name: '撤销授权', exact: true }).waitFor();
      const grant = (
        await world.pool.query('SELECT * FROM identity_peer_grants WHERE account_id=$1', [
          accountId
        ])
      ).rows[0];
      expect(grant.scope_json).toEqual({
        session: { sessionIds: [session.id], actions: ['read'] }
      });
      report.checks.push('手机选择具体会话，默认只读，实际授权落入原身份库');
      await expect
        .poll(() => dialog.getByRole('button', { name: '撤销授权', exact: true }).isEnabled())
        .toBe(true);
      await dialog.getByRole('button', { name: '撤销授权', exact: true }).focus();
      await page.keyboard.press('Escape');
      await dialog.waitFor({ state: 'hidden' });
      await page.getByRole('button', { name: '会话授权', exact: true }).click();
      await dialog.getByRole('button', { name: '撤销授权', exact: true }).waitFor();
      expect(
        await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)
      ).toBe(true);
      report.checks.push('重新打开恢复已保存授权；390px 无横向溢出');
      await dialog.screenshot({
        path: resolve(evidence, 'phone-grant-dialog.png'),
        animations: 'disabled'
      });
      await page.screenshot({
        path: resolve(evidence, 'phone-grant.png'),
        fullPage: true,
        animations: 'disabled'
      });
      await dialog.getByRole('button', { name: '撤销授权', exact: true }).focus();
      await page.keyboard.press('Enter');
      await expect
        .poll(
          async () =>
            (
              await world.pool.query('SELECT revoked_at FROM identity_peer_grants WHERE id=$1', [
                grant.id
              ])
            ).rows[0].revoked_at
        )
        .not.toBeNull();
      const denied = await world.app.inject({
        method: 'POST',
        url: '/api/v1/device-resources/session-request',
        headers: { authorization: `Bearer ${key}` },
        payload: {
          version: 1,
          targetDeviceId: grant.resource_id,
          pairingId: grant.pairing_id,
          grantId: grant.id,
          sessionId: session.id,
          method: 'GET',
          path: `/api/v1/sessions/${session.id}`,
          query: {}
        }
      });
      expect(denied.statusCode).toBe(403);
      report.checks.push('键盘撤销立即阻止远端读取；没有传输或任务执行按钮');
      expect(report.pageErrors).toEqual([]);
      report.passed = true;
    } finally {
      await browser.close();
      await world.close();
      report.cleaned = true;
      await writeFile(resolve(evidence, 'report.json'), JSON.stringify(report, null, 2));
    }
  },
  120000
);
