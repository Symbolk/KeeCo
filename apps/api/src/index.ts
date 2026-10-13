import { loadConfig, configPath } from '@keeco/config';
import { startPluginHost } from './process-supervisor.js';
import { assertRuntimeIdentityStorage } from './local-default-auth.js';

async function main() {
  const args = process.argv.slice(2);
  const config = await loadConfig(configPath(args));
  assertRuntimeIdentityStorage(config.database);
  const host = await startPluginHost({
    entry: new URL('./plugin-host.js', import.meta.url),
    args,
    host: config.server.host,
    port: config.server.port
  });
  const shutdown = () => {
    void host.close().catch(() => {
      process.exitCode = 1;
    });
  };
  process.once('SIGTERM', shutdown);
  process.once('SIGINT', shutdown);
}
main().catch(() => {
  console.error('KeeCo ingress could not start; check configuration and port availability.');
  process.exitCode = 1;
});
