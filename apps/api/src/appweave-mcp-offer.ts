import type { StandardActor } from '@keeco/plugin-platform';
import {
  appweaveCatalog,
  appweaveServiceView,
  type AppweaveServerStatus
} from '@keeco/plugins/appweave-mcp/management';
import type { ManagedPluginService } from './standard-plugin-import.js';
import { readFileSync } from 'node:fs';
import { importManifestPackage } from '@keeco/imports';
import { StandardPluginError } from '@keeco/plugin-platform';

const root = import.meta.resolve('@keeco/plugins/appweave-mcp/agent-plugin/keeco.yaml');
const files = [
  'keeco.yaml',
  'icon.svg',
  'plugin.json',
  'mcp.json',
  'skills/appweave-mcp/SKILL.md'
].map((path) => ({
  path,
  content: readFileSync(new URL(path, root))
}));

const { supply } = importManifestPackage(files);
if (
  supply.packageKey !== 'appweave-mcp' ||
  !supply.components.some((part) => part.id === 'skill:appweave-mcp') ||
  !supply.components.some((part) => part.id === 'mcp:service')
)
  throw new StandardPluginError('invalid_package', 'Invalid AppWeave MCP plugin package');

// Existing installations retain the immutable MCP descriptor and its approved digest.
export const previousAppweaveMcpDigests = new Set([
  'sha256:ea57ba42b415402c3a62a53d3b84b535891f51d324fd82af9340a3432bf91085',
  'sha256:f49c5ea3fce1b93c0c4a499da9eb88b6cf3dc9c27da08f991d2339cb810c44bd',
  'sha256:46053cdcb836a5cee3c728dab206089968ad596d9909b10654550503b4493c66'
]);

export interface AppweaveServer {
  status(actor: StandardActor): Promise<AppweaveServerStatus>;
  start(actor: StandardActor, installationId: string): Promise<void>;
}

/** Only the desktop composition supplies the trusted engine port. */
export function appweaveMcpOffer(server?: AppweaveServer) {
  const managedService: ManagedPluginService = {
    catalog: appweaveCatalog,
    previousDigests: previousAppweaveMcpDigests,
    async status(actor) {
      const status: AppweaveServerStatus = server
        ? await server.status(actor)
        : { state: 'failed', reason: 'toolchain', engines: {} };
      return { ...status, view: appweaveServiceView(status) };
    },
    async start(actor, installation) {
      if (installation.observedState === 'tombstoned')
        return { code: 'appweave_install_failed', status: 409 };
      if (!server) return { code: 'appweave_server_unavailable', status: 503 };
      try {
        await server.start(actor, installation.id);
      } catch (cause) {
        if (cause instanceof StandardPluginError) throw cause;
        const message = cause instanceof Error ? cause.message : '';
        if (message === 'appweave_engine_port_foreign')
          return { code: 'appweave_port_foreign', status: 503 };
        if (message.startsWith('appweave_mcp_toolchain'))
          return { code: 'appweave_toolchain_failed', status: 503 };
      }
      const status = await server.status(actor).catch(() => null);
      if (status?.state === 'running') return { server: status };
      const code =
        status?.reason === 'connection'
          ? 'appweave_connect_failed'
          : status?.reason === 'port'
            ? 'appweave_port_foreign'
            : status?.reason === 'toolchain'
              ? 'appweave_toolchain_failed'
              : 'appweave_engine_failed';
      return { code, status: 503 };
    }
  };
  return {
    key: 'appweave-mcp',
    agentPlugin: supply,
    managedService,
    scope: async () => 'user' as const
  };
}
