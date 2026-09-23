import { loadConfig } from '@keeco/config';
import { buildApp } from './app.js';

async function main(): Promise<void> {
  const [, , configPath, tenantId] = process.argv;
  if (!configPath || !tenantId || process.argv.length !== 4) {
    throw new Error('Usage: install-office <config-yaml> <tenant-id>');
  }
  const built = await buildApp(await loadConfig(configPath));
  try {
    const installation = await built.installFirstPartyOffice(tenantId);
    console.log(
      JSON.stringify({
        tenantId,
        installationId: installation.id,
        desiredState: installation.desiredState,
        observedState: installation.observedState,
        controlVersion: installation.controlVersion
      })
    );
  } finally {
    await built.app.close();
  }
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : 'Office installation failed');
  process.exitCode = 1;
});
