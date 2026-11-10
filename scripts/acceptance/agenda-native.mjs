// Disposable UI data, real daily host meeting.open only; never borrows its vault or business database.
import { acceptancePath } from './acceptance-location.mjs';
import { randomBytes } from 'node:crypto';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { configSchema } from '@keeco/config';
import { startPersonalLocal } from '../../apps/api/dist/local-entry.js';
import {
  HostKeyProvider,
  SocketHostControlTransport
} from '../../apps/api/dist/host-key-provider.js';
const root = await mkdtemp(join(tmpdir(), 'keeco-agenda-native-'));
const evidence = resolve('.local/agenda-native-acceptance');
const cookieName = `isolated_agenda_native_${process.pid}`;
// Override only with invitations the operator owns; opening Tencent may immediately join.
const feishuInvitation = process.env.KEECO_ACCEPT_FEISHU_LINK ?? 'https://vc.feishu.cn/j/000000000';
const tencentInvitation =
  process.env.KEECO_ACCEPT_TENCENT_LINK ?? 'https://meeting.tencent.com/s/isolated';
const transport = new SocketHostControlTransport({
  socketPath: acceptancePath(undefined, 'run/host-control.sock'),
  handshakePath: acceptancePath(undefined, 'run/host-control.nonce')
});
const host = new HostKeyProvider({ transport });
let runtime,
  stopping = false;
const report = { cleaned: false, isolatedData: true, realHost: true, launches: [] };
async function close() {
  if (stopping) return;
  stopping = true;
  await runtime?.close();
  await transport.close();
  await rm(root, { recursive: true, force: true });
  report.cleaned = true;
  await writeFile(join(evidence, 'report.json'), JSON.stringify(report, null, 2));
  process.exit(report.error ? 1 : 0);
}
process.on('SIGINT', () => void close());
process.on('SIGTERM', () => void close());
try {
  await mkdir(evidence, { recursive: true });
  const key = randomBytes(32),
    start = Date.now() + 3600000;
  const dates = {
    startsAt: new Date(start).toISOString(),
    endsAt: new Date(start + 1800000).toISOString(),
    revisionAt: new Date(Date.now() - 1000).toISOString()
  };
  runtime = await startPersonalLocal(
    configSchema.parse({
      server: { port: 24322 },
      identity: {
        mode: 'local-default',
        localOrigin: 'http://127.0.0.1:24322',
        cookieName
      },
      personal: { dataRoot: join(root, 'data') },
      artifacts: { directory: join(root, 'attachments') },
      logging: { level: 'silent' },
      dev: { ui: { upstream: 'http://127.0.0.1:5173' } }
    }),
    {
      agendaTencentCliDriver: {
        available: true,
        login: async () => {},
        identity: async () => ({ openId: 'isolated-native', label: '隔离验收' }),
        remove: async () => {},
        read: async () => ({
          events: [
            {
              externalId: 'native-tencent',
              title: '腾讯会议 · 客户端验收',
              text: 'https://meeting.tencent.com/s/isolated',
              meetingCode: '000000000',
              allDay: false,
              status: 'scheduled',
              ...dates
            }
          ],
          cancelledIds: []
        })
      },
      hostKey: {
        id: 'isolated-native',
        state: async () => 'available',
        current: async () => ({ keyId: 'isolated-native', key }),
        historical: async () => null,
        close: async () => {},
        openMeetingUrl: async (url, code) => {
          const receipt = await host.openMeetingUrl(url, code);
          report.launches.push({
            provider: new URL(url).hostname,
            hasMeetingCode: !!code,
            ...receipt
          });
          await writeFile(join(evidence, 'report.json'), JSON.stringify(report, null, 2));
          return receipt;
        }
      }
    }
  );
  const bootstrap = await runtime.accounts.localDefault({
    ip: '127.0.0.1',
    userAgent: 'isolated-agenda-native'
  });
  const headers = {
    host: '127.0.0.1:24322',
    origin: 'http://127.0.0.1:24322',
    cookie: `${cookieName}=${bootstrap.login.token}`
  };
  async function post(url, payload) {
    const r = await runtime.app.inject({ method: 'POST', url, headers, payload });
    if (r.statusCode !== 200) throw new Error(`${url}: ${r.statusCode} ${r.body}`);
    return r.json();
  }
  const command = (payload) => post('/api/v1/meeting-agenda', payload);
  const { source } = await command({
    action: 'create-source',
    provider: 'feishu',
    label: '飞书隔离验收'
  });
  await command({
    action: 'import',
    sourceId: source.id,
    event: {
      externalId: 'native-feishu',
      title: '飞书 · 客户端验收',
      text: feishuInvitation,
      ...dates
    }
  });
  await post('/api/v1/connectors/tencent-meeting', { action: 'authorize' });
  let status;
  for (let i = 0; i < 100; i++) {
    status = (
      await runtime.app.inject({ url: '/api/v1/connectors/tencent-meeting', headers })
    ).json();
    if (status.connections?.length) break;
    await new Promise((r) => setTimeout(r, 50));
  }
  const discovery = await command({ action: 'discover-calendars' });
  await command({
    action: 'connect-calendars',
    calendars: discovery.calendars
      .filter((c) => c.reference?.provider === 'tencent-meeting')
      .map((c) => c.reference)
  });
  const fallback = await command({
    action: 'create-source',
    provider: 'tencent-meeting',
    label: '网页回退验收'
  });
  await command({
    action: 'import',
    sourceId: fallback.source.id,
    event: {
      externalId: 'web-fallback',
      title: '腾讯会议 · 网页回退验收',
      text: tencentInvitation,
      ...dates
    }
  });
  console.log(JSON.stringify({ ready: true, origin: 'http://127.0.0.1:24322', pid: process.pid }));
} catch (error) {
  report.error = String(error);
  await close();
}
