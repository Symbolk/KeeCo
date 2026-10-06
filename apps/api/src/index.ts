import { loadConfig, configPath } from '@keeco/config';
import { buildApp } from './app.js';
import {
  acquireRuntimeAdmission,
  assertTrialEntrypoint,
  assertTrialSchema,
  assertReleaseSchema,
  RuntimeAdmissionError
} from '@keeco/storage';

async function main() {
  const args = process.argv.slice(2);
  const config = await loadConfig(configPath(args));
  assertTrialEntrypoint(config, 'api');
  const publicationFlag = args.indexOf('--publication');
  const publicationId = publicationFlag >= 0 ? args[publicationFlag + 1] : undefined;
  if (publicationFlag >= 0 && (!publicationId || !/^sha256:[0-9a-f]{64}$/.test(publicationId)))
    throw new Error('--publication requires one exact SHA-256 publication ID');
  const admission = config.database
    ? await acquireRuntimeAdmission(
        config.database,
        config.runtime.deploymentMode === 'single-process-trial',
        () => {
          console.error('Runtime admission connection lost; terminating this execution owner');
          process.exit(1);
        },
        config.runtime.authority
      )
    : null;
  let built: Awaited<ReturnType<typeof buildApp>>;
  try {
    if (config.database) await assertReleaseSchema(config.database);
    if (config.runtime.deploymentMode === 'single-process-trial')
      await assertTrialSchema(config.database!);
    built = await buildApp(config, {
      ...(publicationId ? { publishedCompositionId: publicationId } : {})
    });
  } catch (error) {
    await admission?.release();
    throw error;
  }
  const { app } = built;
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
      await admission?.release();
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
    await admission?.release();
    throw error;
  }
}

main().catch((error: unknown) => {
  if (error instanceof RuntimeAdmissionError) console.error(error.code);
  console.error(
    'KeeCo could not start. Check YAML configuration, dependencies and port availability.'
  );
  process.exitCode = 1;
});
