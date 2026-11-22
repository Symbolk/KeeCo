import { join } from 'node:path';
import { AppWeaveHost } from '../modules/appweave-mcp/host/generated-plugins.js';
import { appweaveSessionPolicy } from '../modules/appweave-mcp/session-policy.js';
import { createAppweaveLocalContribution } from '../modules/appweave-mcp/host/contribution.js';
import type { GeneratedPluginBrowser } from './generated-plugin-contracts.js';
import type {
  LocalPluginContributionFactory,
  LocalPluginHostPorts
} from './local-host-contracts.js';

/** The shipped profile selects implementations; API hosts consume the common contribution contract. */
const shippedLocalContributions: readonly LocalPluginContributionFactory[] = [
  createAppweaveLocalContribution
];

export function createLocalPluginContributions(
  ports: LocalPluginHostPorts,
  factories: readonly LocalPluginContributionFactory[] = shippedLocalContributions
) {
  const contributions = factories.map((create) => create(ports));
  const ids = new Set<string>();
  for (const contribution of contributions) {
    if (ids.has(contribution.id)) throw new Error('duplicate_local_plugin_contribution');
    ids.add(contribution.id);
  }
  return contributions;
}

export function createGeneratedPluginServices(options: {
  root: string;
  evidenceDirectory: string;
  browser: GeneratedPluginBrowser;
}) {
  const providers = [
    new AppWeaveHost({
      directory: join(options.root, 'appweave'),
      evidenceDirectory: options.evidenceDirectory,
      browser: options.browser
    })
  ];
  return {
    async services(...args: Parameters<AppWeaveHost['services']>) {
      return (await Promise.all(providers.map((provider) => provider.services(...args)))).flat();
    }
  };
}

export function sessionPluginSelectionPolicy(packageKey: string) {
  return appweaveSessionPolicy(packageKey);
}
