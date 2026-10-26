import { assetLocalization } from '@keeco/contracts';
import type { Pool, PoolClient, QueryResultRow } from 'pg';
import {
  isValidPluginDigest,
  type AgentPluginView,
  type PluginCatalog
} from '@keeco/plugins/builtin/agents';
import { digestOf, sha256Hex } from './plugin-market-shared.js';

const projection = 'agent-catalog/v1';

export interface AgentMarketOffer {
  readonly ref: { offerId: string; revisionId: string; digest: string };
  readonly document: Record<string, unknown>;
  readonly view: AgentPluginView;
}

/** The runtime's usable provider becomes one immutable market offer revision. */
export function agentMarketOffer(
  tenantId: string,
  userId: string,
  view: AgentPluginView
): AgentMarketOffer {
  if (
    !tenantId.trim() ||
    !userId.trim() ||
    !view.installationHandle.trim() ||
    !view.componentKey.trim() ||
    !view.pluginKey.trim() ||
    !isValidPluginDigest(view.projectionDigest) ||
    !isValidPluginDigest(view.policyReceiptDigest) ||
    !isValidPluginDigest(view.definitionRevisionDigest) ||
    !isValidPluginDigest(view.interfaceSchemaDigest) ||
    !view.operations.length
  )
    throw new Error('Agent plugin catalog returned an invalid executable offer');
  const offerId = `agent-plugin.${sha256Hex(
    JSON.stringify([tenantId, userId, view.installationHandle, view.componentKey, view.pluginKey])
  ).slice(0, 40)}`;
  const revisionId = `revision.${digestOf({ offerId, view }).slice(7, 47)}`;
  const source = view.protocol === 'builtin' ? 'system' : 'plugin';
  const display = {
    ...assetLocalization(view),
    name: view.name ?? view.displayName,
    description: view.description,
    summary: view.description,
    providerName: source === 'system' ? 'KeeCo' : 'Agent Plugins package',
    icon: '',
    abilities: [...view.operations],
    labels: {
      'market.projection': projection,
      'market.audience': userId,
      'plugin.key': view.packageKey,
      'plugin.release': view.packageVersion,
      'plugin.declaration': view.pluginKey,
      'plugin.release_digest': view.projectionDigest,
      'manifest.origin': source === 'system' ? 'first-party' : 'third-party'
    }
  };
  const body = {
    schemaVersion: 'v1',
    offerId,
    revisionId,
    source,
    visibility: { scope: 'user', tenantId, userId },
    contract: 'harness.tool.v1',
    assemblyClass: 'execution_extension',
    display,
    interface: {
      protocol: view.protocol,
      interfaceSchemaDigest: view.interfaceSchemaDigest,
      allowedOperations: [...view.operations]
    },
    contributions: [],
    dependencies: [],
    runtimeProvider: {
      installationHandle: view.installationHandle,
      projectionDigest: view.projectionDigest,
      componentKey: view.componentKey,
      definitionRevisionDigest: view.definitionRevisionDigest,
      policyReceiptDigest: view.policyReceiptDigest,
      pluginKey: view.pluginKey
    }
  };
  const digest = digestOf({ namespace: 'keeco/agent-market-offer/v1', body });
  const ref = { offerId, revisionId, digest };
  return { ref, document: { ...body, ref }, view };
}

/** Rebuild only mutable heads. Historical exact revisions remain retained. */
export async function reconcileAgentMarketOffers(options: {
  pool: Pool;
  /** Caller-owned transaction, used when selection and offer projection commit together. */
  client?: PoolClient;
  catalog: PluginCatalog;
  /** A preflight catalog snapshot avoids reentering its DB store under a selection lock. */
  views?: readonly AgentPluginView[];
  tenantId: string;
  userId: string;
}): Promise<ReadonlyMap<string, AgentMarketOffer>> {
  const views =
    options.views ??
    (await options.catalog.listPlugins(
      {
        tenantId: options.tenantId,
        userId: options.userId,
        workspaceIds: [],
        includeAllScopes: false
      },
      0
    ));
  const offers = views.map((view) => agentMarketOffer(options.tenantId, options.userId, view));
  const byId = new Map(offers.map((offer) => [offer.ref.offerId, offer]));
  if (byId.size !== offers.length) throw new Error('Agent plugin catalog has duplicate offers');
  const ownedClient = options.client === undefined;
  const client = options.client ?? (await options.pool.connect());
  try {
    if (ownedClient) await client.query('BEGIN');
    await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [
      `agent-market-offers:${options.tenantId}:${options.userId}`
    ]);
    for (const offer of offers) {
      const { ref, document } = offer;
      const inserted = await client.query(
        `INSERT INTO plugin_market_offer_revisions
           (tenant_id, offer_id, revision_id, digest, document)
         VALUES ($1,$2,$3,$4,$5)
         ON CONFLICT (tenant_id, offer_id, revision_id) DO NOTHING`,
        [options.tenantId, ref.offerId, ref.revisionId, ref.digest, JSON.stringify(document)]
      );
      if (inserted.rowCount === 0) {
        const prior = (
          await client.query<QueryResultRow>(
            `SELECT digest, document FROM plugin_market_offer_revisions
             WHERE tenant_id=$1 AND offer_id=$2 AND revision_id=$3`,
            [options.tenantId, ref.offerId, ref.revisionId]
          )
        ).rows[0];
        if (prior?.['digest'] !== ref.digest || digestOf(prior['document']) !== digestOf(document))
          throw new Error('Agent market offer revision identity collision');
      }
      const existing = (
        await client.query<QueryResultRow>(
          `SELECT display FROM plugin_market_offers WHERE tenant_id=$1 AND offer_id=$2 FOR UPDATE`,
          [options.tenantId, ref.offerId]
        )
      ).rows[0];
      const labels = (existing?.['display'] as { labels?: Record<string, string> } | undefined)
        ?.labels;
      if (
        existing &&
        (labels?.['market.projection'] !== projection ||
          labels['market.audience'] !== options.userId)
      )
        throw new Error('Agent market offer head identity collision');
      await client.query(
        `INSERT INTO plugin_market_offers
           (tenant_id, offer_id, source, contract, assembly_class, display, latest_revision_id, latest_digest)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8)
         ON CONFLICT (tenant_id, offer_id) DO UPDATE SET
           source=EXCLUDED.source, contract=EXCLUDED.contract,
           assembly_class=EXCLUDED.assembly_class, display=EXCLUDED.display,
           latest_revision_id=EXCLUDED.latest_revision_id, latest_digest=EXCLUDED.latest_digest`,
        [
          options.tenantId,
          ref.offerId,
          document['source'],
          document['contract'],
          document['assemblyClass'],
          JSON.stringify(document['display']),
          ref.revisionId,
          ref.digest
        ]
      );
    }
    await client.query(
      `DELETE FROM plugin_market_offers
       WHERE tenant_id=$1 AND display->'labels'->>'market.projection'=$2
         AND display->'labels'->>'market.audience'=$3
         AND offer_id <> ALL($4::text[])`,
      [options.tenantId, projection, options.userId, offers.map((offer) => offer.ref.offerId)]
    );
    if (ownedClient) await client.query('COMMIT');
    return byId;
  } catch (cause) {
    if (!ownedClient) throw cause;
    try {
      await client.query('ROLLBACK');
    } catch (rollbackError) {
      throw new AggregateError(
        [cause, rollbackError],
        'Agent offer reconciliation rollback failed',
        {
          cause: rollbackError
        }
      );
    }
    throw cause;
  } finally {
    if (ownedClient) client.release();
  }
}
