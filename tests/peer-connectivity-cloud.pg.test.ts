import { randomBytes } from 'node:crypto';
import { mkdtemp, rm, mkdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { configSchema } from '@keeco/config';
import type { PeerConnectionsStatus } from '@keeco/contracts';
import { startPersonalLocal } from '../apps/api/src/local-entry.js';
import { allocateLoopbackPort } from '../apps/desktop/src/config-bootstrap.js';
import { cloudCredentialWorld } from './helpers/cloud-credentials.js';

it('performs remote first pairing using actual cloud registration, credentials and relay authorization', async () => {
  const root = await mkdtemp(join(tmpdir(), 'keeco-remote-cloud-isolated-'));
  const cloud = await cloudCredentialWorld();
  const hosts: Awaited<ReturnType<typeof startPersonalLocal>>[] = [];
  try {
    const origin = await cloud.app.listen({ host: '127.0.0.1', port: 0 });
    const instanceId = (await cloud.app.inject('/api/v1/connection-instance')).json()
      .instanceId as string;
    const open = async (label: string) => {
      const key = randomBytes(32);
      const localPort = await allocateLoopbackPort();
      const localOrigin = `http://127.0.0.1:${localPort}`;
      let network = true;
      const host = await startPersonalLocal(
        configSchema.parse({
          logging: { level: 'silent' },
          server: { port: localPort },
          ...(process.env.PEER_CONNECTIVITY_UI === '1'
            ? { dev: { ui: { upstream: 'http://127.0.0.1:5173' } } }
            : {}),
          personal: { dataRoot: join(root, label, 'data') },
          artifacts: { directory: join(root, label, 'attachments') },
          identity: {
            mode: 'local-default',
            localOrigin,
            cookieName: 'isolated_relay_' + label
          }
        }),
        {
          admissionRuns: true,
          hostKey: {
            id: label,
            state: async () => 'available',
            current: async () => ({ keyId: label, key }),
            historical: async () => null,
            close: async () => {}
          },
          peerNetwork: {
            addresses: () =>
              network
                ? [
                    {
                      interfaceName: 'isolated',
                      address: '127.0.0.1',
                      family: 'IPv4',
                      cidr: '127.0.0.1/8',
                      internal: false,
                      discoveryAvailable: true
                    }
                  ]
                : []
          },
          peerAdvertisement: { start: async () => ({ close: async () => {} }) }
        }
      );
      hosts.push(host);
      const boot = await host.accounts.localDefault({ ip: '127.0.0.1', userAgent: label });
      const headers = {
        host: new URL(localOrigin).host,
        origin: localOrigin,
        cookie: `isolated_relay_${label}=${boot.login.token}`
      };
      const command = async <T>(action: string, payload: object = {}) => {
        const r = await host.app.inject({
          method: 'POST',
          url: '/api/v1/connectors/devices/lan/' + action,
          headers,
          payload
        });
        expect(r.statusCode, r.body).toBe(200);
        return r.json<T>();
      };
      network = false;
      const registered = await cloud.app.inject({
        method: 'POST',
        url: '/api/v1/auth/register',
        payload: { email: label + '@relay.test', password: 'isolated-relay-password-123' }
      });
      expect(registered.statusCode, registered.body).toBe(201);
      const cookie = cloud.cookieOf(registered);
      const invitation = await cloud.app.inject({
        method: 'POST',
        url: '/api/v1/account/device-access',
        headers: { host: new URL(origin).host, origin, cookie },
        payload: {}
      });
      expect(invitation.statusCode, invitation.body).toBe(200);
      const connected = await host.app.inject({
        method: 'POST',
        url: '/api/v1/account/connection/connect',
        headers,
        payload: {
          authorizationCode: invitation.json().authorizationCode,
          confirmAccountId: registered.json().accountId
        }
      });
      expect(connected.statusCode, connected.body).toBe(200);
      const rows = await host.runtime.context.sqliteDatabase.query(
        'SELECT id,device_id FROM identity_account_connections WHERE instance_id=?',
        [instanceId]
      );
      return {
        host,
        localOrigin,
        localPort,
        command,
        headers,
        token: boot.login.token,
        accountId: boot.login.principal.authentication.accountId,
        cookie,
        connectionId: String(rows.rows[0]!.id),
        cloudDeviceId: String(rows.rows[0]!.device_id),
        network: (value: boolean) => {
          network = value;
        }
      };
    };
    const a = await open('source'),
      b = await open('target');
    expect(a.accountId).not.toBe(b.accountId);
    const invitation = await b.command<{ code: string }>('remote-invite', {
      connectionId: b.connectionId,
      ttlSeconds: 3600
    });
    const { pairingId } = await a.command<{ pairingId: string }>('remote-join', {
      code: invitation.code,
      connectionId: a.connectionId,
      ttlSeconds: 3600
    });
    await b.command('decide', { pairingId, approve: true });
    await a.command('sync', { pairingId });
    const service = a.host.runtime.context.peerConnections.service;
    await a.command('check-connection', { pairingId });
    expect((await a.command<PeerConnectionsStatus>('status')).pairs[0]).toMatchObject({
      state: 'paired',
      grants: [],
      connection: { path: 'wss-relay' }
    });
    expect((await a.command<PeerConnectionsStatus>('status')).device?.deviceId).toBeTruthy();
    expect((await a.command<PeerConnectionsStatus>('status')).listener).toBe('off');
    if (process.env.PEER_CONNECTIVITY_UI === '1') {
      a.network(true);
      const { chromium } = await import('playwright');
      const browser = await chromium.launch({ headless: true });
      const directory = '.local/peer-connectivity-ui';
      await mkdir(directory, { recursive: true });
      try {
        const context = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
        await context.addCookies([
          { name: 'isolated_relay_source', value: a.token, url: a.localOrigin }
        ]);
        const page = await context.newPage();
        await page.goto(a.localOrigin + '/profile/devices');
        const open = async () => {
          const item = page.locator('.local-peer-device').first();
          await item.locator('.local-peer-device-summary').click();
          await item.getByRole('button', { name: '更多操作', exact: true }).click();
          await page.getByRole('menuitem', { name: '跨网络连接', exact: true }).click();
          return page.getByRole('dialog');
        };
        let dialog = await open();
        await dialog.getByRole('combobox', { name: '连接方式', exact: true }).click();
        await page.keyboard.press('ArrowUp');
        await page.keyboard.press('Enter');
        const saved = page.waitForResponse(
          (r) => r.url().endsWith('/lan/remote-configure') && r.request().method() === 'POST'
        );
        await dialog.getByRole('button', { name: '允许跨网络连接', exact: true }).click();
        expect((await saved).status()).toBe(200);
        expect((await a.command<PeerConnectionsStatus>('status')).pairs[0]?.connectionMode).toBe(
          'direct-preferred'
        );
        await page.keyboard.press('Escape');
        await page.reload();
        dialog = await open();
        await dialog.getByText('自动直连', { exact: true }).waitFor();
        for (const width of [1440, 390, 320]) {
          await page.setViewportSize({ width, height: 1000 });
          await expect
            .poll(() => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), {
              timeout: 5000
            })
            .toBe(true);
          await dialog.waitFor({ state: 'visible' });
          await page.waitForFunction(() => {
            const modal = document.querySelector('.ant-modal');
            return !!modal && getComputedStyle(modal).transform === 'none';
          });
          await page.screenshot({ path: join(directory, `network-${width}.png`), animations: 'disabled' });
        }
        await dialog.getByRole('button', { name: '停止跨网络连接', exact: true }).click();
        await expect
          .poll(
            async () => (await a.command<PeerConnectionsStatus>('status')).pairs[0]?.connectionMode
          )
          .toBe('lan-only');
        await page.keyboard.press('Escape');
        await a.command('remote-configure', {
          pairingId,
          connectionId: a.connectionId,
          ttlSeconds: 3600,
          mode: 'relay-only'
        });
      } catch (error) {
        await browser
          .contexts()[0]
          ?.pages()[0]
          ?.screenshot({ path: join(directory, 'failure.png') });
        throw error;
      } finally {
        await browser.close();
      }
    }
    // Real cloud owner retires only this isolated device's service credential.
    await cloud.pool.query(
      'UPDATE identity_device_credential_generations SET retired_at=now() WHERE device_id=$1',
      [a.cloudDeviceId]
    );
    await expect
      .poll(
        async () => {
          try {
            await service.call(await service.trust.pair(pairingId), '/v1/hello', { version: 1 });
            return true;
          } catch {
            return false;
          }
        },
        { timeout: 10000 }
      )
      .toBe(false);
    expect((await a.command<PeerConnectionsStatus>('status')).pairs[0]?.state).toBe('paired');
  } finally {
    for (const host of hosts.reverse()) await host.close();
    await cloud.close();
    await rm(root, { recursive: true, force: true });
  }
}, 120000);
