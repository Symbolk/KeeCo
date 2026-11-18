import type { StandardActor, StandardResourceContext } from '@keeco/plugin-platform';
import type { SqliteDatabase } from '@keeco/storage';
import type { DiscoveredMcpService } from '@keeco/contracts';
import type { MemoryServerStatus } from '@keeco/plugins/builtin/memory/public';
import { linKeeMemOffer } from './linkeemem-offer.js';

type Target = {
  installation: string;
  tenant: string;
  subject: string;
  url: string;
  requires_auth: number;
  client_installation: string | null;
};
const component = 'mcp:linkeemem';

type ExistingClient = (actor: StandardActor, installation: string, url: string) => Promise<string>;
type Scan = () => Promise<{ listeners: DiscoveredMcpService[]; scanFailed: boolean }>;
export function isLocalLinKeeMem(server: DiscoveredMcpService) {
  const url = URL.parse(server.url);
  return (
    !!url &&
    server.name.toLowerCase() === 'linkeemem' &&
    ['http:', 'https:'].includes(url.protocol) &&
    !url.username &&
    !url.password &&
    !url.search &&
    !url.hash &&
    /^(127(?:\.\d+){3}|\[::1\])$/.test(url.hostname)
  );
}
export function preferredLocalLinKeeMem(listeners: readonly DiscoveredMcpService[]) {
  const candidates = listeners.filter(isLocalLinKeeMem);
  // The scan is URL-sorted, with the shipped port preferred on first selection.
  return candidates.find((s) => s.url === 'http://127.0.0.1:8765/mcp') ?? candidates[0];
}
export async function detectLocalLinKeeMem(scan: Scan) {
  const result = await scan();
  const server = preferredLocalLinKeeMem(result.listeners);
  if (!server && result.scanFailed) throw new Error('linkeemem_discovery_unavailable');
  return server;
}
/** The installed client keeps one endpoint across restarts, including when its server is offline. */
export async function openLocalLinKeeMem(db: SqliteDatabase) {
  await db.migrate('linkeemem-client-target', 1, [
    {
      sql: 'CREATE TABLE linkeemem_client_target(installation TEXT PRIMARY KEY, tenant TEXT NOT NULL, subject TEXT NOT NULL, url TEXT NOT NULL)'
    }
  ]);
  await db.migrate('linkeemem-client-authorization', 1, [
    {
      sql: 'ALTER TABLE linkeemem_client_target ADD COLUMN requires_auth INTEGER NOT NULL DEFAULT 0'
    }
  ]);
  await db.migrate('linkeemem-client-installation', 1, [
    { sql: 'ALTER TABLE linkeemem_client_target ADD COLUMN client_installation TEXT' }
  ]);
  let current: Target | undefined;
  const owned = (actor: StandardActor, target: Target) =>
    actor.subjectKind === 'user' &&
    actor.tenantId === target.tenant &&
    actor.subjectId === target.subject;

  // An installed receipt without a client target is the host's embedded server.
  // Only an explicit start may discover and select a different endpoint.
  async function restore(
    actor: StandardActor,
    installation: string,
    existingClient: ExistingClient
  ) {
    const saved = (
      await db.query(
        'SELECT installation,tenant,subject,url,requires_auth,client_installation FROM linkeemem_client_target WHERE installation=?',
        [installation]
      )
    ).rows[0] as Target | undefined;
    if (saved && !owned(actor, saved)) throw new Error('linkeemem_target_not_owned');
    if (saved) {
      if (!saved.client_installation) {
        saved.client_installation = await existingClient(actor, installation, saved.url);
        await db.query(
          'UPDATE linkeemem_client_target SET client_installation=? WHERE installation=?',
          [saved.client_installation, installation]
        );
      }
      current = saved;
      return saved;
    }
    current = undefined;
  }

  return {
    restore,
    selected(actor: StandardActor) {
      return current && owned(actor, current) ? current : undefined;
    },
    clientOnly() {
      return !!current;
    },
    async select(
      actor: StandardActor,
      installation: string,
      scan: Scan,
      existingClient: ExistingClient,
      expectedUrl?: string
    ) {
      const saved = await restore(actor, installation, existingClient);
      if (saved) {
        if (expectedUrl && saved.url !== expectedUrl) throw new Error('linkeemem_endpoint_changed');
        return saved;
      }
      const server = await detectLocalLinKeeMem(scan);
      if (expectedUrl && server?.url !== expectedUrl) throw new Error('linkeemem_endpoint_changed');
      current = undefined;
      if (!server) return;
      const target = {
        installation,
        client_installation: await existingClient(actor, installation, server.url),
        tenant: actor.tenantId,
        subject: actor.subjectId,
        requires_auth: server.requiresAuthorization ? 1 : 0,
        url: server.url
      };
      await db.query(
        'INSERT INTO linkeemem_client_target(installation, tenant, subject, url, requires_auth, client_installation) VALUES(?,?,?,?,?,?)',
        [
          installation,
          target.tenant,
          target.subject,
          target.url,
          target.requires_auth,
          target.client_installation
        ]
      );
      current = target;
      return target;
    },
    resolve(context: StandardResourceContext) {
      if (context.component.id !== component) return undefined;
      const core = context.revisionDigest === linKeeMemOffer.agentPlugin.digest;
      if (!current || current.client_installation !== context.installationId) {
        return core ? null : undefined;
      }
      if (!owned(context.actor, current)) return null;
      return { url: current.url, serverName: 'linkeemem' };
    },
    clientStatus(
      target: Target,
      connected: boolean,
      issue?: 'connection' | 'authorization'
    ): MemoryServerStatus {
      return {
        state: connected ? 'connected' : 'client',
        endpoint: target.url,
        ...(issue === 'connection' ? { reason: 'connection' as const } : {}),
        ...(target.requires_auth || issue === 'authorization'
          ? { requiresAuthorization: true }
          : {}),
        installationId: target.client_installation ?? target.installation
      };
    }
  };
}
