import { loadConfig, configPath } from '@keeco/config';
import { buildApp } from './app.js';

async function main() {
  const config = await loadConfig(configPath(process.argv.slice(2)));
  const { app } = await buildApp(config);
  let stopping = false;
  const shutdown = async () => {
    if (stopping) return;
    stopping = true;
    const force = setTimeout(() => {
      console.error('Shutdown timed out');
      process.exit(1);
    }, 10000);
    force.unref();
    let closed = false;
    try {
      await app.close();
      closed = true;
    } catch {
      console.error('Shutdown failed');
      process.exitCode = 1;
    } finally {
      // A rejected close is not a cleanup receipt. Keep the final process
      // fence armed while any failed owner still holds an active handle.
      if (closed) clearTimeout(force);
    }
  };
  process.once('SIGTERM', () => {
    void shutdown();
  });
  process.once('SIGINT', () => {
    void shutdown();
  });
  try {
    await app.listen({ host: config.server.host, port: config.server.port });
  } catch (error) {
    await app.close();
    throw error;
  }
}

main().catch(() => {
  console.error(
    'KeeCo could not start. Check YAML configuration, dependencies and port availability.'
  );
  process.exitCode = 1;
});
