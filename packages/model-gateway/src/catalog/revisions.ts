import { createHash } from 'node:crypto';
import type { Pool } from 'pg';
import { z } from 'zod';
import {
  resolveAuthorizedModelById,
  type AuthorizedModelBinding,
  type ModelAccessPolicy,
  type ModelPrincipal
} from '../resolver.js';
import type { ModelCatalogStore } from './port.js';
import { CatalogError } from './types.js';

const digestSchema = z.string().regex(/^sha256:[0-9a-f]{64}$/);
const pinSchema = z
  .object({
    routing: z.object({ version: z.literal(1), protocol: z.string().min(1) }).optional(),
    modelId: z.string().min(1),
    catalogId: z.string().min(1),
    providerId: z.string().min(1),
    providerRouteId: z.string().min(1),
    providerKey: z.string().min(1),
    baseUrl: z.string().min(1),
    upstreamModelId: z.string().min(1),
    ingressProtocol: z.string().min(1),
    upstreamProtocol: z.string().min(1),
    routeStrategy: z.literal('native'),
    rpmLimit: z.number().int().nonnegative().nullable(),
    tpmLimit: z.number().int().nonnegative().nullable(),
    contextWindowTokens: z.number().int().nonnegative().nullable(),
    modelOutputTokens: z.number().int().nonnegative().nullable(),
    complianceTags: z.array(z.string()),
    routeRevisionDigest: digestSchema,
    policyDigest: digestSchema
  })
  .strict();

export type ModelPublicationPin = z.infer<typeof pinSchema>;
export type ModelPublicationRevision = ModelPublicationPin & { revisionDigest: string };

function digest(value: unknown): string {
  return `sha256:${createHash('sha256').update(JSON.stringify(value)).digest('hex')}`;
}

/** Explicit allowlist: credentials, timestamps, previews and mutable grants
 * never enter a publication snapshot. Key rotation preserves semantic identity.
 */
function pinOf({ model, route, provider }: AuthorizedModelBinding): ModelPublicationPin {
  let address: URL;
  try {
    address = new URL(provider.baseUrl);
  } catch {
    throw new CatalogError(
      'modelhub_invalid_request',
      400,
      'Publication requires a valid HTTP(S) provider base URL'
    );
  }
  if (
    !['http:', 'https:'].includes(address.protocol) ||
    address.username ||
    address.password ||
    address.search ||
    address.hash
  ) {
    throw new CatalogError(
      'modelhub_invalid_request',
      400,
      'Publication requires a provider base URL without userinfo, query or fragment; configure credentials separately'
    );
  }
  const complianceTags = [...new Set(route.complianceTags)].sort();
  return pinSchema.parse({
    routing: { version: 1, protocol: route.protocol },
    modelId: model.modelId,
    catalogId: model.id,
    providerId: provider.id,
    providerRouteId: route.id,
    providerKey: provider.providerKey,
    baseUrl: provider.baseUrl,
    upstreamModelId: route.upstreamModelId,
    ingressProtocol: route.protocol,
    upstreamProtocol: route.protocol,
    routeStrategy: 'native',
    rpmLimit: provider.rpmLimit,
    tpmLimit: provider.tpmLimit,
    contextWindowTokens: model.contextLength,
    modelOutputTokens: model.maxOutputTokens,
    complianceTags,
    routeRevisionDigest: digest([
      'model-route/v1',
      route.id,
      provider.id,
      provider.baseUrl,
      route.protocol,
      route.upstreamModelId
    ]),
    policyDigest: digest([
      'model-policy/v1',
      model.ownerUserId,
      provider.ownerUserId,
      provider.rpmLimit,
      provider.tpmLimit,
      model.contextLength,
      model.maxOutputTokens,
      complianceTags
    ])
  });
}

function revisionOf(tenantId: string, pin: ModelPublicationPin): ModelPublicationRevision {
  // Parsing fixes property order after jsonb deserialization as well as checking shape.
  const normalized = pinSchema.parse(pin);
  return { ...normalized, revisionDigest: digest(['model-publication/v1', tenantId, normalized]) };
}

/**
 * Normalize a persisted snapshot back into a wire revision. Shared by every
 * revision store so digest rules cannot drift between hosts.
 */
export function modelPublicationRevisionOf(
  tenantId: string,
  snapshot: unknown
): ModelPublicationRevision {
  return revisionOf(tenantId, pinSchema.parse(snapshot));
}

export interface ModelPublicationRevisionStore {
  save(tenantId: string, revision: ModelPublicationRevision): Promise<void>;
  read(tenantId: string, revisionDigest: string): Promise<ModelPublicationRevision | null>;
}

export class PgModelPublicationRevisionStore implements ModelPublicationRevisionStore {
  constructor(private readonly pool: Pool) {}

  async save(tenantId: string, revision: ModelPublicationRevision): Promise<void> {
    const { revisionDigest, ...snapshot } = revision;
    await this.pool.query(
      `INSERT INTO model_publication_revisions (tenant_id, revision_digest, catalog_id, snapshot)
       VALUES ($1,$2,$3,$4::jsonb) ON CONFLICT (tenant_id, revision_digest) DO NOTHING`,
      [tenantId, revisionDigest, revision.catalogId, JSON.stringify(snapshot)]
    );
    const persisted = await this.read(tenantId, revisionDigest);
    if (!persisted) throw new Error('Model publication revision persistence failed');
  }

  async read(tenantId: string, revisionDigest: string): Promise<ModelPublicationRevision | null> {
    const result = await this.pool.query<{ catalog_id: string; snapshot: unknown }>(
      'SELECT catalog_id, snapshot FROM model_publication_revisions WHERE tenant_id=$1 AND revision_digest=$2',
      [tenantId, revisionDigest]
    );
    const row = result.rows[0];
    if (!row) return null;
    const revision = revisionOf(tenantId, pinSchema.parse(row.snapshot));
    if (revision.revisionDigest !== revisionDigest || revision.catalogId !== row.catalog_id) {
      throw new Error('Model publication revision integrity failure');
    }
    return revision;
  }
}

export class ModelPublicationRevisionService {
  constructor(
    private readonly catalog: ModelCatalogStore,
    private readonly policy: ModelAccessPolicy,
    private readonly revisions: ModelPublicationRevisionStore
  ) {}

  async capture(actor: ModelPrincipal, catalogId: string): Promise<ModelPublicationRevision> {
    const binding = await resolveAuthorizedModelById(this.catalog, this.policy, actor, catalogId);
    const revision = revisionOf(actor.tenantId, pinOf(binding));
    await this.revisions.save(actor.tenantId, revision);
    return revision;
  }

  async resolve(actor: ModelPrincipal, revisionDigest: string): Promise<ModelPublicationRevision> {
    const revision = await this.revisions.read(actor.tenantId, revisionDigest);
    if (!revision) throw new CatalogError('modelhub_not_found', 404, 'Model revision not found');
    // Even an immutable snapshot never substitutes for current permission.
    const live = await resolveAuthorizedModelById(
      this.catalog,
      this.policy,
      actor,
      revision.catalogId,
      revision.routing?.protocol ?? revision.ingressProtocol,
      true
    );
    // Published physical facts remain immutable evidence. Both old and new
    // releases authorize the same catalog identity; the gateway owns live routes.
    if (live.model.id !== revision.catalogId)
      throw new CatalogError('model_revision_drift', 409, 'Model identity changed');
    return revision;
  }
}
