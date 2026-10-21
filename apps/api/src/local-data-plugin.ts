import type { FastifyInstance, FastifyRequest } from 'fastify';
import type { KeyObject } from 'node:crypto';
import type { SqliteDatabase } from '@keeco/storage';
import type { ArtifactService, ArtifactReferenceRetainer } from '@keeco/artifacts';
import {
  SqliteStandardPluginStore,
  StandardPluginService,
  TrustedServiceOwner,
  trustedServiceArtifactRetainer,
  type StandardActor,
  type StandardAuthority,
  type TrustedServicePin
} from '@keeco/plugin-platform';
import { registerStandardPluginRoutes } from './standard-plugin-import.js';

/** Explicit composition root. First-party keys and verified accounts come from the host, never package inputs.
 * Can be mounted in an isolated personal-local host without changing Harness or daily user data. */
export async function openLocalDataPluginHost(options: {
  app: FastifyInstance;
  database: SqliteDatabase;
  artifacts(references: ArtifactReferenceRetainer): ArtifactService;
  authority: StandardAuthority;
  resolveActor(request: FastifyRequest): Promise<StandardActor | null>;
  publisher(key: string): KeyObject | null;
  authorizeRun(actor: StandardActor, runId: string): Promise<boolean>;
  sealedContext?: ConstructorParameters<typeof TrustedServiceOwner>[1]['sealedContext'];
  ports(pin: TrustedServicePin): Record<string, unknown>;
  owners?: ConstructorParameters<typeof StandardPluginService>[1]['owners'];
  catalogAvailable?: boolean;
  onService?(service: StandardPluginService): void;
}) {
  const store = await SqliteStandardPluginStore.open(options.database);
  let service: StandardPluginService;
  let artifacts: ArtifactService;
  const owner = await TrustedServiceOwner.open(options.database, {
    publisher: options.publisher,
    authorizeRun: options.authorizeRun,
    ...(options.sealedContext ? { sealedContext: options.sealedContext } : {}),
    ports: options.ports,
    service: () => service,
    read: async (context, id) => {
      const { stream } = await artifacts.open(context.actor.tenantId, id);
      const chunks: Buffer[] = [];
      let total = 0;
      for await (const chunk of stream) {
        total += chunk.byteLength;
        if (total > 2 * 1024 * 1024) throw new Error('trusted_service_code_limit');
        chunks.push(Buffer.from(chunk));
      }
      return Buffer.concat(chunks);
    }
  });
  artifacts = options.artifacts(trustedServiceArtifactRetainer(options.database));
  service = new StandardPluginService(store, {
    artifacts,
    authority: options.authority,
    owners: { ...options.owners, 'trusted-service': owner }
  });
  options.onService?.(service);
  registerStandardPluginRoutes(options.app, {
    service,
    resolveActor: options.resolveActor,
    catalogAvailable: options.catalogAvailable ?? false
  });
  options.app.addHook('onClose', () => owner.close());
  return { store, service, owner };
}
