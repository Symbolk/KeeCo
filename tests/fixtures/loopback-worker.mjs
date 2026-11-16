// Explicit test-host transport; the production CLI retains its network policy.
import { loadConfig } from '@keeco/config';
import { createModelProviderFetch } from '@keeco/model-gateway';
import { workerCommand } from '../../apps/cli/dist/worker.js';

const [configPath, ...args] = process.argv.slice(2);
if (!configPath) throw new Error('Isolated worker configuration is required');
await workerCommand(args, await loadConfig(configPath), {
  modelProviderFetch: createModelProviderFetch({ allowPrivate: true })
});
