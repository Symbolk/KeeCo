import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import type {
  LocalPluginContribution,
  LocalPluginHostPorts
} from '../../../composition/local-host-contracts.js';
import { appweaveMcpOffer } from './offer.js';
import { appweaveMcpLayout, createAppweaveMcpService } from './service.js';

/** Bootstrap must be available before MCP activation; installation still owns consent and grants. */
export function createAppweaveLocalContribution(
  ports: LocalPluginHostPorts
): LocalPluginContribution {
  const service = createAppweaveMcpService(ports);
  const layout = appweaveMcpLayout(ports.config);
  return {
    id: 'appweave-mcp',
    offer: appweaveMcpOffer(service.server),
    stdio: {
      executables: {
        'appweave-mcp': {
          entry: process.execPath,
          args: [
            fileURLToPath(import.meta.resolve('@keeco/plugins/appweave-mcp/stdio')),
            join(layout.repoRoot, 'appweave-mcp', 'dist', 'mcp.js')
          ]
        }
      },
      sessionPackages: ['appweave-mcp']
    },
    async start() {
      // An explicit operator configuration preserves the existing startup contract.
      if (ports.config.appweaveMcp) await service.startEngines();
    },
    async restore(actor) {
      if (ports.config.appweaveMcp) return;
      const installed = (await ports.service().listInstallations(actor, 'mcp-server')).find(
        (row) => row.revision.packageKey === 'appweave-mcp'
      );
      if (installed?.installation.desiredState === 'enabled') await service.startEngines();
    },
    stop: () => service.stop()
  };
}
