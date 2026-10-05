import { AcpClientRole, acpHostFromOsIsolatedPort } from '@keeco/protocol-acp';
import type { AppConfig } from '@keeco/config';
import {
  ACP_CLI_USAGE,
  acpAuthorizationPort,
  createAcpCliRuntime,
  createAcpCliStores,
  createIsolationHostFromConfig,
  peerRegistryFromConfig
} from './acp-runtime.js';
import { createBoundedDiagnostics, serveAcpOverStdio } from './acp.js';

function flagValue(args: string[], name: string): string | undefined {
  const index = args.indexOf(`--${name}`);
  if (index < 0) return undefined;
  const value = args[index + 1];
  if (!value || value.startsWith('--')) throw new Error(`--${name} requires a value`);
  return value;
}

/**
 * `keeco acp serve|connect`. Stdout is the ACP protocol channel for serve;
 * every diagnostic goes to stderr through the bounded redacting sink.
 */
export async function acpCommand(args: string[], config: AppConfig): Promise<void> {
  const [action] = args;
  if (action === undefined || action === '--help' || action === 'help') {
    console.error(ACP_CLI_USAGE);
    return;
  }
  if (action !== 'serve' && action !== 'connect') {
    throw new Error(ACP_CLI_USAGE);
  }
  const diagnostics = createBoundedDiagnostics((line) => {
    process.stderr.write(`${line}\n`);
  });

  if (action === 'serve') {
    const runtime = await createAcpCliRuntime(config, { diagnostics });
    const serveConfig = config.acp!.serve!;
    const grant = runtime.serve.admit({
      kind: serveConfig.subject.kind,
      id: serveConfig.subject.id,
      tenantId: config.runtime.tenantId,
      workspaceId: config.runtime.workspaceId
    });
    diagnostics(
      `acp serve: admitted ${serveConfig.subject.kind}:${serveConfig.subject.id} (handle is not printed)`
    );
    const serving = serveAcpOverStdio({
      serve: runtime.serve,
      admissionHandle: grant.handle,
      stdin: process.stdin,
      stdout: process.stdout,
      diagnostics
    });
    const shutdown = async () => {
      process.stdin.destroy();
      await serving.done;
      await runtime.close();
    };
    process.once('SIGINT', () => void shutdown());
    process.once('SIGTERM', () => void shutdown());
    await serving.done;
    await runtime.close();
    return;
  }

  const peerId = flagValue(args.slice(1), 'peer');
  if (!peerId) throw new Error(ACP_CLI_USAGE);
  const serveConfig = config.acp?.serve;
  if (!serveConfig) {
    throw new Error(
      'Configure acp.serve.subject in YAML; outbound connect needs an acting principal'
    );
  }
  // Composition-time refusal: unsupported platforms throw here, never spawn.
  const host = createIsolationHostFromConfig(config, { onStderr: diagnostics });
  const stores = createAcpCliStores(config, () => diagnostics('database connection lost'));
  const role = new AcpClientRole({
    authorization: acpAuthorizationPort(),
    registry: peerRegistryFromConfig(config),
    protocolStore: stores.protocolStore,
    host: acpHostFromOsIsolatedPort(host),
    config: { clientInfo: { name: 'keeco-acp-client', version: '0.1.0' } }
  });
  try {
    const connection = await role.connect({
      peerId,
      principal: {
        kind: serveConfig.subject.kind,
        id: serveConfig.subject.id,
        tenantId: config.runtime.tenantId,
        workspaceId: config.runtime.workspaceId
      }
    });
    const info = connection.record.peerAgentInfo;
    diagnostics(
      `acp connect: peer ${peerId} initialized agent=${info?.name ?? 'unknown'} protocol=${String(connection.record.peerProtocolVersion ?? 'unknown')}`
    );
    await connection.close('cli-connect-complete');
  } finally {
    await role.close();
    if (host.close) await host.close();
    if (stores.pool) await stores.pool.end();
  }
}
