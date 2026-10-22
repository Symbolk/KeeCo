import { app, session } from 'electron';
import { join } from 'node:path';
import { HostControlServer } from '../../apps/desktop/dist/host-control.js';
import { createSystemProxyResolver } from '../../apps/desktop/dist/system-proxy.js';

const root = process.argv.at(-1);
app.setPath('userData', join(root, 'electron'));
void app
  .whenReady()
  .then(async () => {
    app.dock?.hide();
    const server = await HostControlServer.start({
      socketPath: join(root, 'host.sock'),
      noncePath: join(root, 'nonce'),
      platform: process.platform,
      log: () => {},
      files: { resolve: () => null },
      vault: {
        status: async () => ({ state: 'unavailable', backend: 'test', keyCount: 0, reason: null }),
        list: async () => [],
        get: async () => {
          throw Error('unused');
        },
        put: async () => {},
        remove: async () => {}
      },
      hostInfo: {
        appVersion: 'test',
        platform: process.platform,
        arch: process.arch,
        packaged: false,
        protocol: 1
      },
      resolveSystemProxy: createSystemProxyResolver((url) =>
        session.defaultSession.resolveProxy(url)
      )
    });
    process.on('SIGTERM', () => {
      void server.close().finally(() => app.exit());
    });
    process.stdout.write('KEECO_PROXY_READY\n');
  })
  .catch((error) => {
    process.stderr.write(String(error));
    app.exit(1);
  });
