import type { FastifyInstance, FastifyRequest } from 'fastify';
import type { Pool, PoolClient, QueryResultRow } from 'pg';
import type { AgentPluginView, PluginCatalog } from '@keeco/plugins/builtin/agents';
import {
  assertTenantContext,
  digestOf,
  MarketError,
  marketFail,
  marketProblem,
  newId,
  parsePageSize,
  allowedQuery,
  SignedCursorCodec
} from './plugin-market-shared.js';
import { reconcileAgentMarketOffers } from './plugin-market-agent-offers.js';
import { cordisPluginOffer } from './cordis-plugin-offers.js';
import { cordisExecutionView } from './cordis-plugin-views.js';
import type { CordisPluginDocument } from './cordis-plugin-catalog.js';
import {
  reconcileSubjectPolicy,
  type MarketPolicySource,
  type MarketSubject
} from './plugin-market-policies.js';

/**
 * The harness offer/policy/selection engine, ported from the legacy
 * pluginmarket catalog + policy + publication services. All state is local
 * PostgreSQL (migration 0058): immutable offer revisions, subject policy
 * revisions, immutable resolved selections and the CAS subject binding.
 *
 * Selection resolution (the legacy PublicationService core): inherit slots
 * take the policy defaults (reason "default"), explicit slots take the
 * requested exact refs (reason "explicit"), dependency rules with
 * autoSelect add their target (reason "dependency"); cardinality window,
 * conflict rules, dependency-missing and unknown offers are 422
 * plugin_selection_rejected with the legacy violations extension.
 */

export interface OfferEngineOptions {
  pool: Pool;
  /** The same live, actor-scoped provider catalog used by Agent candidate resolution. */
  pluginCatalog?: PluginCatalog | null;
  /** Enable exact tool offers only for verified Cordis-owned business views. */
  cordisExecutionCatalog?: boolean;
  /** Plugin-facing reads use the Cordis inventory. Candidate tool binding
   * continues to use the separate, exact business-capability ports. */
  cordis?: (actor: {
    tenantId: string;
    userId: string;
  }) => Promise<readonly CordisPluginDocument[]>;
  /** The saved consumer drafts own Agent/Workflow plugin slot requirements. */
  policySource?: MarketPolicySource | null;
  /** Fail-closed tenant permission judgment (workspace.access / agent.manage). */
  authorize: (actor: { tenantId: string; userId: string }, permission: string) => Promise<boolean>;
  resolveActor: (request: FastifyRequest) => { tenantId: string; userId: string } | null;
}

interface ExactRef {
  offerId: string;
  revisionId: string;
  digest: string;
}

const EXACT_REF_FIELDS = ['offerId', 'revisionId', 'digest'] as const;

function exactRef(value: unknown, what: string): ExactRef {
  if (value === null || typeof value !== 'object')
    throw marketFail.invalid(`Invalid ${what} reference.`);
  const record = value as Record<string, unknown>;
  for (const field of EXACT_REF_FIELDS) {
    if (typeof record[field] !== 'string' || (record[field] as string).trim() === '') {
      throw marketFail.invalid(`Invalid ${what} reference.`);
    }
  }
  return {
    offerId: record['offerId'] as string,
    revisionId: record['revisionId'] as string,
    digest: record['digest'] as string
  };
}

function subjectOf(query: Record<string, string>): MarketSubject {
  const kind = query['subjectKind'] ?? '';
  const id = query['subjectId'] ?? '';
  if ((kind !== 'agent' && kind !== 'workflow') || id.trim() === '') {
    throw marketFail.invalid('Plugin subject is invalid.');
  }
  return { kind, id: id.trim() };
}

/** A saved selection is data, not a verified executable publication. */
export function savedCompositionPreview(
  document: Record<string, unknown>,
  sourceSnapshot: Record<string, unknown>
) {
  const composition = {
    selection: document['ref'],
    policy: document['policy'],
    slots: document['slots']
  };
  return {
    selection: document['ref'],
    policy: document['policy'],
    sourceSnapshot,
    compositionDigest: digestOf(composition),
    runtime: {
      state: 'not_prepared' as const,
      publicationId: null,
      reason: 'No verified executable composition has been prepared for this selection.'
    }
  };
}

function liveOfferAvailability(ref: ExactRef, available: boolean) {
  return {
    offer: ref,
    status: available ? 'available' : 'unavailable',
    sourceRevisionId: ref.revisionId,
    sourceRevisionDigest: ref.digest,
    observedAt: new Date().toISOString(),
    reasonCode: available ? 'available' : 'source-unavailable',
    observationDigest: digestOf({ ref, available })
  };
}

export function registerPluginMarketOffers(
  app: FastifyInstance,
  options: OfferEngineOptions
): void {
  // Encapsulated scope: MarketError renders the legacy problem envelope here.
  void app.register(async (scope) => {
    scope.setErrorHandler((error, request, reply) => {
      if (error instanceof MarketError) return marketProblem(reply, request, error);
      throw error;
    });
    const { pool, authorize, resolveActor } = options;
    const cursorCodec = new SignedCursorCodec(
      Buffer.from(digestOf('keeco-plugin-market-cursor-key') + digestOf('v2'), 'utf8')
    );

    const requirePermission = async (
      request: FastifyRequest,
      permission: string
    ): Promise<{ tenantId: string; userId: string }> => {
      const actor = resolveActor(request);
      if (!actor)
        throw new MarketError(
          401,
          'plugin_market_permission_denied',
          'Authentication is required.'
        );
      assertTenantContext(request, actor.tenantId);
      if (!(await authorize(actor, permission))) throw marketFail.denied();
      return actor;
    };

    // ------------------------------------------------------------------ offers
    scope.get('/api/v1/plugin-market/offers', async (request, reply) => {
      const actor = await requirePermission(request, 'workspace.access');
      if (options.cordis) {
        const query = allowedQuery(request, [
          'tenantId',
          'source',
          'contract',
          'availability',
          'pageSize',
          'cursor'
        ]);
        const pageSize = parsePageSize(query['pageSize'], 50);
        const cursor = query['cursor'] ? cursorCodec.decode(query['cursor']) : null;
        if (cursor && (cursor['version'] !== 'cordis-v1' || typeof cursor['after'] !== 'string'))
          throw marketFail.cursor();
        const documents = await options.cordis(actor);
        const executableViews =
          options.cordisExecutionCatalog && options.pluginCatalog
            ? await options.pluginCatalog.listPlugins(
                { ...actor, workspaceIds: [], includeAllScopes: false },
                0
              )
            : [];
        const active =
          options.cordisExecutionCatalog && options.pluginCatalog
            ? await reconcileAgentMarketOffers({
                pool,
                catalog: options.pluginCatalog,
                views: executableViews.filter((view) =>
                  documents.some((document) => cordisExecutionView(document, [view]))
                ),
                ...actor
              })
            : null;
        const items = documents
          .map((document) => {
            const view = cordisExecutionView(document, executableViews);
            const offer = view
              ? [...(active?.values() ?? [])].find(
                  (offer) =>
                    offer.view.installationHandle === view.installationHandle &&
                    offer.view.componentKey === view.componentKey
                )
              : null;
            if (!offer) return cordisPluginOffer(document).item;
            const metadata = cordisPluginOffer(document).item;
            return {
              ...metadata,
              latestKnown: offer.ref,
              contract: 'harness.tool.v1',
              assemblyClass: 'execution_extension',
              display: offer.document['display'] as typeof metadata.display,
              availability: liveOfferAvailability(offer.ref, true)
            };
          })
          .filter(
            (item) =>
              (!query['source'] || item.source === query['source']) &&
              (!query['contract'] || item.contract === query['contract']) &&
              (!query['availability'] || item.availability.status === query['availability'])
          )
          .sort((a, b) => a.latestKnown.offerId.localeCompare(b.latestKnown.offerId))
          .filter((item) => !cursor || item.latestKnown.offerId > String(cursor['after']));
        const page = items.slice(0, pageSize);
        return reply.send({
          items: page,
          nextCursor:
            items.length > pageSize
              ? cursorCodec.encode({
                  version: 'cordis-v1',
                  after: page.at(-1)!.latestKnown.offerId
                })
              : ''
        });
      }
      const activeOffers = options.pluginCatalog
        ? await reconcileAgentMarketOffers({
            pool,
            catalog: options.pluginCatalog,
            tenantId: actor.tenantId,
            userId: actor.userId
          })
        : null;
      const query = allowedQuery(request, [
        'tenantId',
        'source',
        'contract',
        'availability',
        'pageSize',
        'cursor'
      ]);
      const pageSize = parsePageSize(query['pageSize'], 50);
      const after = query['cursor'] ? cursorCodec.decode(query['cursor']) : null;
      const filters = [actor.tenantId];
      const where: string[] = ['tenant_id = $1'];
      if (options.pluginCatalog) {
        filters.push(actor.userId);
        where.push(
          `(display->'labels'->>'market.projection' IS DISTINCT FROM 'agent-catalog/v1'
            OR display->'labels'->>'market.audience' = $${filters.length})`
        );
      }
      if (query['source']) {
        filters.push(query['source']);
        where.push(`source = $${filters.length}`);
      }
      if (query['contract']) {
        filters.push(query['contract']);
        where.push(`contract = $${filters.length}`);
      }
      if (after) {
        filters.push(String(after['createdAt'] ?? ''), String(after['offerId'] ?? ''));
        where.push(
          `(created_at, offer_id) > ($${filters.length - 1}::timestamptz, $${filters.length})`
        );
      }
      const result = await pool.query<QueryResultRow>(
        `SELECT offer_id, source, contract, assembly_class, display, latest_revision_id, latest_digest, created_at
       FROM plugin_market_offers WHERE ${where.join(' AND ')}
       ORDER BY created_at, offer_id LIMIT $${filters.length + 1}`,
        [...filters, pageSize + 1]
      );
      const rows = result.rows;
      const enterpriseProvided =
        (
          await pool.query("SELECT 1 FROM identity_tenants WHERE id=$1 AND kind='organization'", [
            actor.tenantId
          ])
        ).rows.length > 0;
      const hasNext = rows.length > pageSize;
      const page = hasNext ? rows.slice(0, pageSize) : rows;
      const last = page.at(-1);
      return reply.send({
        items: page.map((row) => {
          const ref = {
            offerId: row['offer_id'],
            revisionId: row['latest_revision_id'],
            digest: row['latest_digest']
          } as ExactRef;
          const projected =
            (row['display'] as { labels?: Record<string, string> })?.labels?.[
              'market.projection'
            ] === 'agent-catalog/v1';
          return {
            display: row['display'],
            latestKnown: ref,
            source: row['source'],
            enterpriseProvided:
              enterpriseProvided && (row['source'] === 'managed' || row['source'] === 'plugin'),
            contract: row['contract'],
            assemblyClass: row['assembly_class'],
            ...(projected
              ? {
                  availability: liveOfferAvailability(
                    ref,
                    activeOffers?.get(ref.offerId)?.ref.digest === ref.digest
                  )
                }
              : {}),
            createdAt: new Date(String(row['created_at'])).toISOString()
          };
        }),
        nextCursor:
          hasNext && last
            ? cursorCodec.encode({
                createdAt: new Date(String(last['created_at'])).toISOString(),
                offerId: last['offer_id']
              })
            : ''
      });
    });

    scope.get('/api/v1/plugin-market/offers/detail', async (request, reply) => {
      const actor = await requirePermission(request, 'workspace.access');
      const query = allowedQuery(request, ['tenantId', 'offerId', 'revisionId', 'digest']);
      const ref = exactRef(
        { offerId: query['offerId'], revisionId: query['revisionId'], digest: query['digest'] },
        'offer'
      );
      if (options.cordis && ref.offerId.startsWith('cordis.')) {
        const offer = (await options.cordis(actor))
          .map(cordisPluginOffer)
          .find(
            (item) =>
              item.item.latestKnown.offerId === ref.offerId &&
              item.item.latestKnown.revisionId === ref.revisionId &&
              item.item.latestKnown.digest === ref.digest
          );
        if (!offer) throw marketFail.notFound();
        return reply.send(offer.detail);
      }
      const result = await pool.query<QueryResultRow>(
        `SELECT document, created_at FROM plugin_market_offer_revisions
       WHERE tenant_id = $1 AND offer_id = $2 AND revision_id = $3 AND digest = $4`,
        [actor.tenantId, ref.offerId, ref.revisionId, ref.digest]
      );
      const row = result.rows[0];
      if (!row) throw marketFail.notFound();
      const document = row['document'] as Record<string, unknown>;
      const visibility = document['visibility'] as Record<string, unknown> | undefined;
      if (
        document['runtimeProvider'] &&
        (visibility?.['tenantId'] !== actor.tenantId || visibility['userId'] !== actor.userId)
      )
        throw marketFail.notFound();
      const projected =
        (document['display'] as { labels?: Record<string, string> } | undefined)?.labels?.[
          'market.projection'
        ] === 'agent-catalog/v1';
      const active =
        projected && options.pluginCatalog
          ? await reconcileAgentMarketOffers({
              pool,
              catalog: options.pluginCatalog,
              tenantId: actor.tenantId,
              userId: actor.userId
            })
          : null;
      return reply.send({
        offer: document,
        enterpriseProvided:
          (document['source'] === 'managed' || document['source'] === 'plugin') &&
          (
            await pool.query("SELECT 1 FROM identity_tenants WHERE id=$1 AND kind='organization'", [
              actor.tenantId
            ])
          ).rows.length > 0,
        ...(projected
          ? {
              availability: liveOfferAvailability(
                ref,
                active?.get(ref.offerId)?.ref.digest === ref.digest
              )
            }
          : {}),
        createdAt: new Date(String(row['created_at'])).toISOString()
      });
    });

    // ---------------------------------------------------------------- policies
    scope.get('/api/v1/plugin-market/policies/detail', async (request, reply) => {
      const actor = await requirePermission(request, 'workspace.access');
      const query = allowedQuery(request, [
        'tenantId',
        'subjectKind',
        'subjectId',
        'policyId',
        'revisionId',
        'digest'
      ]);
      const subject = subjectOf(query);
      const exact =
        query['policyId'] !== undefined ||
        query['revisionId'] !== undefined ||
        query['digest'] !== undefined;
      let row: QueryResultRow | undefined;
      if (exact) {
        const ref = exactRef(
          { offerId: query['policyId'], revisionId: query['revisionId'], digest: query['digest'] },
          'policy'
        );
        row = (
          await pool.query<QueryResultRow>(
            `SELECT document FROM plugin_market_policies
           WHERE tenant_id = $1 AND subject_kind = $2 AND subject_id = $3
             AND policy_id = $4 AND revision_id = $5 AND digest = $6`,
            [actor.tenantId, subject.kind, subject.id, ref.offerId, ref.revisionId, ref.digest]
          )
        ).rows[0];
      } else {
        if (options.policySource) {
          const derived = await reconcileSubjectPolicy({
            pool,
            source: options.policySource,
            tenantId: actor.tenantId,
            subject
          });
          return reply.send(derived.document);
        }
        // Current effective policy: the newest revision for the subject, else
        // the deterministic empty default (the legacy default-policy branch).
        row = (
          await pool.query<QueryResultRow>(
            `SELECT document FROM plugin_market_policies
           WHERE tenant_id = $1 AND subject_kind = $2 AND subject_id = $3
           ORDER BY created_at DESC, revision_id DESC LIMIT 1`,
            [actor.tenantId, subject.kind, subject.id]
          )
        ).rows[0];
        if (!row) {
          const fallback = defaultPolicy(subject.kind);
          return reply.send(fallback);
        }
      }
      if (!row) throw marketFail.notFound();
      return reply.send(row['document']);
    });

    // --------------------------------------------------------------- selections
    scope.get('/api/v1/plugin-market/selections/detail', async (request, reply) => {
      const actor = await requirePermission(request, 'workspace.access');
      const query = allowedQuery(request, [
        'tenantId',
        'subjectKind',
        'subjectId',
        'selectionId',
        'revisionId',
        'digest'
      ]);
      const subject = subjectOf(query);
      const exact =
        query['selectionId'] !== undefined ||
        query['revisionId'] !== undefined ||
        query['digest'] !== undefined;
      let row: QueryResultRow | undefined;
      let binding: QueryResultRow | undefined;
      if (exact) {
        const ref = exactRef(
          {
            offerId: query['selectionId'],
            revisionId: query['revisionId'],
            digest: query['digest']
          },
          'selection'
        );
        row = (
          await pool.query<QueryResultRow>(
            `SELECT document, source_snapshot FROM plugin_market_selections
           WHERE tenant_id = $1 AND subject_kind = $2 AND subject_id = $3
             AND selection_id = $4 AND revision_id = $5 AND digest = $6`,
            [actor.tenantId, subject.kind, subject.id, ref.offerId, ref.revisionId, ref.digest]
          )
        ).rows[0];
        if (!row) throw marketFail.notFound();
        binding = (
          await pool.query<QueryResultRow>(
            `SELECT selection_id, revision_id, digest, generation, updated_at
           FROM plugin_market_subject_bindings
           WHERE tenant_id = $1 AND subject_kind = $2 AND subject_id = $3
             AND selection_id = $4 AND revision_id = $5 AND digest = $6`,
            [actor.tenantId, subject.kind, subject.id, ref.offerId, ref.revisionId, ref.digest]
          )
        ).rows[0];
      } else {
        binding = (
          await pool.query<QueryResultRow>(
            `SELECT selection_id, revision_id, digest, generation, updated_at
           FROM plugin_market_subject_bindings
           WHERE tenant_id = $1 AND subject_kind = $2 AND subject_id = $3`,
            [actor.tenantId, subject.kind, subject.id]
          )
        ).rows[0];
        if (!binding) throw marketFail.notFound();
        row = (
          await pool.query<QueryResultRow>(
            `SELECT document, source_snapshot FROM plugin_market_selections
           WHERE tenant_id = $1 AND subject_kind = $2 AND subject_id = $3
             AND selection_id = $4 AND revision_id = $5 AND digest = $6`,
            [
              actor.tenantId,
              subject.kind,
              subject.id,
              binding['selection_id'],
              binding['revision_id'],
              binding['digest']
            ]
          )
        ).rows[0];
        if (!row) throw marketFail.notFound();
      }
      const document = row['document'] as Record<string, unknown>;
      return reply.send({
        selection: document,
        ...(binding
          ? {
              binding: {
                selection: {
                  selectionId: binding['selection_id'],
                  revisionId: binding['revision_id'],
                  digest: binding['digest']
                },
                generation: Number(binding['generation']),
                updatedAt: new Date(String(binding['updated_at'])).toISOString()
              }
            }
          : {})
      });
    });

    const resolveSelection = async (
      tenantId: string,
      userId: string,
      body: Record<string, unknown>,
      client?: PoolClient,
      liveViews?: readonly AgentPluginView[] | null
    ): Promise<{ resolved: Record<string, unknown>; snapshot: Record<string, unknown> }> => {
      const database = client ?? pool;
      const activeOffers = options.pluginCatalog
        ? await reconcileAgentMarketOffers({
            pool,
            ...(client ? { client } : {}),
            ...(liveViews ? { views: liveViews } : {}),
            catalog: options.pluginCatalog,
            tenantId,
            userId
          })
        : null;
      const subject = body['subject'];
      if (subject === null || typeof subject !== 'object')
        throw marketFail.invalid('Plugin subject is invalid.');
      const subjectRecord = subject as Record<string, unknown>;
      const kind = subjectRecord['kind'];
      const subjectId = subjectRecord['id'];
      if (
        (kind !== 'agent' && kind !== 'workflow') ||
        typeof subjectId !== 'string' ||
        !subjectId.trim()
      ) {
        throw marketFail.invalid('Plugin subject is invalid.');
      }
      const policy = exactRef(
        {
          offerId: (body['policy'] as Record<string, unknown>)?.['policyId'],
          revisionId: (body['policy'] as Record<string, unknown>)?.['revisionId'],
          digest: (body['policy'] as Record<string, unknown>)?.['digest']
        },
        'policy'
      );
      if (options.policySource) {
        const current = await reconcileSubjectPolicy({
          pool: database,
          ...(client ? { draftClient: client } : {}),
          source: options.policySource,
          tenantId,
          subject: { kind, id: subjectId }
        });
        if (
          current.ref.policyId !== policy.offerId ||
          current.ref.revisionId !== policy.revisionId ||
          current.ref.digest !== policy.digest
        )
          throw marketFail.conflict('Plugin policy changed with the consumer draft.');
      }
      const policyRow = (
        await database.query<QueryResultRow>(
          `SELECT document FROM plugin_market_policies
         WHERE tenant_id = $1 AND subject_kind = $2 AND subject_id = $3
           AND policy_id = $4 AND revision_id = $5 AND digest = $6`,
          [tenantId, kind, subjectId, policy.offerId, policy.revisionId, policy.digest]
        )
      ).rows[0];
      const defaultDocument = defaultPolicy(kind);
      const defaultRef = defaultDocument['ref'] as Record<string, unknown>;
      if (!policyRow) {
        const matchesDefault =
          policy.offerId === defaultRef['policyId'] &&
          policy.revisionId === defaultRef['revisionId'] &&
          policy.digest === defaultRef['digest'];
        if (!matchesDefault) throw marketFail.notFound();
        const storedPolicy = (
          await database.query<QueryResultRow>(
            `SELECT 1 FROM plugin_market_policies
             WHERE tenant_id = $1 AND subject_kind = $2 AND subject_id = $3 LIMIT 1`,
            [tenantId, kind, subjectId]
          )
        ).rows[0];
        if (storedPolicy) throw marketFail.notFound();
      }
      const policyDocument = (policyRow?.['document'] ?? defaultDocument) as {
        slots?: Array<Record<string, unknown>>;
        conflictRules?: Array<Record<string, unknown>>;
        dependencyRules?: Array<Record<string, unknown>>;
      };
      const requested = Array.isArray(body['slots'])
        ? (body['slots'] as Array<Record<string, unknown>>)
        : [];
      const bySlot = new Map<string, Record<string, unknown>>();
      for (const intent of requested) {
        const slotId = intent['slotId'];
        if (typeof slotId !== 'string' || !slotId || bySlot.has(slotId))
          throw marketFail.invalid('Slot intent is invalid.');
        bySlot.set(slotId, intent);
      }
      const policySlots = new Map(
        (policyDocument.slots ?? []).map((slot) => [String(slot['slotId'] ?? ''), slot])
      );
      if (
        policySlots.size !== (policyDocument.slots ?? []).length ||
        [...bySlot.keys()].some((slotId) => !policySlots.has(slotId))
      )
        throw marketFail.invalid('Selection has an unknown or duplicate policy slot.');
      const violations: Array<Record<string, unknown>> = [];
      const resolvedSlots: Array<Record<string, unknown>> = [];
      const loadOffer = async (
        ref: unknown,
        slot: Record<string, unknown>
      ): Promise<QueryResultRow | undefined> => {
        const exact = exactRef(ref, 'offer');
        if (activeOffers) {
          const active = activeOffers.get(exact.offerId);
          if (
            !active ||
            active.ref.revisionId !== exact.revisionId ||
            active.ref.digest !== exact.digest
          )
            return undefined;
        }
        const row = (
          await database.query<QueryResultRow>(
            `SELECT document FROM plugin_market_offer_revisions
           WHERE tenant_id = $1 AND offer_id = $2 AND revision_id = $3 AND digest = $4`,
            [tenantId, exact.offerId, exact.revisionId, exact.digest]
          )
        ).rows[0];
        if (!row) return undefined;
        const offer = row['document'] as Record<string, unknown>;
        const iface = offer['interface'] as Record<string, unknown> | undefined;
        const provider = offer['runtimeProvider'] as Record<string, unknown> | undefined;
        if (
          slot['contract'] !== offer['contract'] ||
          slot['assemblyClass'] !== offer['assemblyClass']
        )
          return undefined;
        const requiredOperations = slot['requiredOperations'];
        const allowedOperations = Array.isArray(iface?.['allowedOperations'])
          ? (iface['allowedOperations'] as unknown[])
          : [];
        if (
          requiredOperations !== undefined &&
          (!Array.isArray(requiredOperations) ||
            requiredOperations.some(
              (operation) => typeof operation !== 'string' || !allowedOperations.includes(operation)
            ))
        )
          return undefined;
        const definitionDigest = slot['definitionRevisionDigest'];
        if (
          typeof definitionDigest === 'string' &&
          definitionDigest !== '' &&
          provider?.['definitionRevisionDigest'] !== definitionDigest
        )
          return undefined;
        const requirements = slot['requirements'] as Record<string, unknown> | undefined;
        if (requirements) {
          if (
            requirements['contract'] !== offer['contract'] ||
            requirements['assemblyClass'] !== offer['assemblyClass'] ||
            requirements['interfaceSchemaDigest'] !== iface?.['interfaceSchemaDigest']
          )
            return undefined;
          if (
            !Array.isArray(requirements['requiredOperations']) ||
            (requirements['requiredOperations'] as unknown[]).some(
              (operation) => typeof operation !== 'string' || !allowedOperations.includes(operation)
            )
          )
            return undefined;
        }
        return row;
      };
      const selectedPairs: Array<{ slotId: string; ref: ExactRef; reason: string }> = [];
      for (const slot of policyDocument.slots ?? []) {
        const slotId = String(slot['slotId'] ?? '');
        const mode = bySlot.get(slotId)?.['mode'] ?? 'inherit';
        if (mode !== 'inherit' && mode !== 'explicit' && mode !== 'disabled')
          throw marketFail.invalid('Slot mode is invalid.');
        const chosen: ExactRef[] = [];
        const reasons = new Map<string, string>();
        const push = (ref: ExactRef, reason: string): void => {
          chosen.push(ref);
          reasons.set(`${ref.offerId}\u0000${ref.revisionId}`, reason);
        };
        if (mode === 'disabled') {
          // empty slot
        } else if (mode === 'explicit') {
          const offers = bySlot.get(slotId)?.['offers'];
          if (!Array.isArray(offers)) throw marketFail.invalid('Explicit slot requires offers.');
          for (const offer of offers) {
            const ref = exactRef(offer, 'offer');
            const row = await loadOffer(ref, slot);
            if (!row) {
              violations.push({
                code: 'explicit-selection-unavailable',
                slotId,
                offerRef: ref,
                message: 'The explicitly selected offer is unavailable.'
              });
              continue;
            }
            push(ref, 'explicit');
          }
        } else {
          const defaults = Array.isArray(slot['defaults']) ? (slot['defaults'] as unknown[]) : [];
          for (const def of defaults) {
            const ref = exactRef(def, 'offer');
            const row = await loadOffer(ref, slot);
            if (!row) {
              violations.push({
                code: 'default-unavailable',
                slotId,
                offerRef: ref,
                message: 'A default offer is unavailable.'
              });
              continue;
            }
            push(ref, 'default');
          }
        }
        for (const ref of chosen)
          selectedPairs.push({
            slotId,
            ref,
            reason: reasons.get(`${ref.offerId}\u0000${ref.revisionId}`) ?? 'explicit'
          });
        resolvedSlots.push({
          slotId,
          mode,
          selections: chosen.map((ref) => ({
            offer: ref,
            reason: reasons.get(`${ref.offerId}\u0000${ref.revisionId}`) ?? 'explicit',
            availability: {
              offer: ref,
              status: 'available',
              sourceRevisionId: policy.revisionId,
              sourceRevisionDigest: policy.digest,
              observedAt: new Date().toISOString(),
              reasonCode: 'available',
              observationDigest: digestOf({ ref })
            }
          }))
        });
      }
      const selectedKeys = new Set(
        selectedPairs.map(
          (pair) =>
            `${pair.slotId}\u0000${pair.ref.offerId}\u0000${pair.ref.revisionId}\u0000${pair.ref.digest}`
        )
      );
      const keyOf = (target: Record<string, unknown> | undefined): string => {
        const slotId = String(target?.['slotId'] ?? '');
        const offer = target?.['offer'] as Record<string, unknown> | undefined;
        return `${slotId}\u0000${offer?.['offerId']}\u0000${offer?.['revisionId']}\u0000${offer?.['digest']}`;
      };
      // Dependency additions precede final conflict and cardinality checks.
      for (const rule of policyDocument.dependencyRules ?? []) {
        const selected = rule['selected'] as Record<string, unknown> | undefined;
        const requires = rule['requires'] as Record<string, unknown> | undefined;
        const autoSelect = rule['autoSelect'] === true;
        if (selectedKeys.has(keyOf(selected))) {
          if (selectedKeys.has(keyOf(requires))) continue;
          if (autoSelect && requires) {
            const slotId = String(requires['slotId'] ?? '');
            const ref = exactRef(requires['offer'], 'offer');
            const policySlot = policySlots.get(slotId);
            const row = policySlot ? await loadOffer(ref, policySlot) : undefined;
            if (!row) {
              violations.push({
                code: 'dependency-missing',
                ruleId: String(rule['ruleId'] ?? ''),
                message: 'A dependency offer is unavailable.'
              });
              continue;
            }
            const slot = resolvedSlots.find((entry) => entry['slotId'] === slotId);
            const selection = {
              offer: ref,
              reason: 'dependency',
              availability: {
                offer: ref,
                status: 'available',
                sourceRevisionId: policy.revisionId,
                sourceRevisionDigest: policy.digest,
                observedAt: new Date().toISOString(),
                reasonCode: 'available',
                observationDigest: digestOf({ ref })
              }
            };
            if (slot && slot['mode'] !== 'disabled') {
              (slot['selections'] as unknown[]).push(selection);
            } else {
              violations.push({
                code: 'dependency-missing',
                ruleId: String(rule['ruleId'] ?? ''),
                message: 'A dependency cannot enter a disabled or unknown slot.'
              });
              continue;
            }
            selectedKeys.add(keyOf(requires));
          } else {
            violations.push({
              code: 'dependency-missing',
              ruleId: String(rule['ruleId'] ?? ''),
              message: 'The selection is missing a dependency.'
            });
          }
        }
      }
      for (const rule of policyDocument.conflictRules ?? []) {
        if (
          selectedKeys.has(keyOf(rule['left'] as Record<string, unknown> | undefined)) &&
          selectedKeys.has(keyOf(rule['right'] as Record<string, unknown> | undefined))
        )
          violations.push({
            code: 'conflict',
            ruleId: String(rule['ruleId'] ?? ''),
            message: 'The selection violates a conflict rule.'
          });
      }
      for (const resolved of resolvedSlots) {
        const slotId = String(resolved['slotId']);
        const policySlot = policySlots.get(slotId)!;
        const count = (resolved['selections'] as unknown[]).length;
        const min = Number(policySlot['minSelections'] ?? 0);
        const max = Number(policySlot['maxSelections'] ?? 0);
        if (count < min || (resolved['mode'] === 'disabled' && count > 0))
          violations.push({
            code: 'cardinality',
            slotId,
            message: 'The slot needs more selections.'
          });
        if (max > 0 && count > max)
          violations.push({
            code: 'cardinality',
            slotId,
            message: 'The slot allows fewer selections.'
          });
      }
      if (violations.length > 0)
        throw marketFail.selection(
          violations,
          'The plugin selection violates its effective policy.'
        );
      const selectionId = newId('sel');
      const revisionId = newId('rev');
      const snapshot = { revisionId: policy.revisionId, digest: policy.digest };
      const resolved = {
        schemaVersion: 'v1',
        ref: { selectionId, revisionId, digest: 'pending' },
        subject: { kind, id: subjectId },
        policy: { policyId: policy.offerId, revisionId: policy.revisionId, digest: policy.digest },
        sourceSnapshot: snapshot,
        slots: resolvedSlots
      };
      const digest = digestOf(resolved);
      resolved['ref'] = { selectionId, revisionId, digest };
      return { resolved, snapshot };
    };

    scope.post('/api/v1/plugin-market/selections/preview', async (request, reply) => {
      const actor = await requirePermission(request, 'agent.manage');
      const body = request.body;
      if (body === null || typeof body !== 'object')
        throw marketFail.invalid('A JSON request body is required.');
      const { resolved, snapshot } = await resolveSelection(
        actor.tenantId,
        actor.userId,
        body as Record<string, unknown>
      );
      return reply.send({ selection: resolved, snapshot });
    });

    scope.post('/api/v1/plugin-market/selections', async (request, reply) => {
      const actor = await requirePermission(request, 'agent.manage');
      const header = request.headers['idempotency-key'];
      const key = typeof header === 'string' ? header.trim() : '';
      if (key === '' || key.length > 256) throw marketFail.idempotency();
      const body = request.body;
      if (body === null || typeof body !== 'object' || Array.isArray(body))
        throw marketFail.invalid('A JSON request body is required.');
      const record = body as Record<string, unknown>;
      const expectedVersion = record['expectedSubjectVersion'];
      if (
        typeof expectedVersion !== 'number' ||
        !Number.isSafeInteger(expectedVersion) ||
        expectedVersion < 0
      )
        throw marketFail.invalid('The expected subject version is required.');
      const rawSubject = record['subject'] as Record<string, unknown> | undefined;
      const subject = subjectOf({
        subjectKind: typeof rawSubject?.['kind'] === 'string' ? rawSubject['kind'] : '',
        subjectId: typeof rawSubject?.['id'] === 'string' ? rawSubject['id'] : ''
      });
      if (rawSubject?.['id'] !== subject.id) throw marketFail.invalid('Plugin subject is invalid.');
      const requestDigest = digestOf({
        tenantId: actor.tenantId,
        userId: actor.userId,
        body: record
      });
      const readReplay = async (database: Pool | PoolClient) => {
        const replayed = (
          await database.query<QueryResultRow>(
            `SELECT request_digest, response FROM plugin_market_selection_requests
             WHERE tenant_id=$1 AND user_id=$2 AND idempotency_key=$3`,
            [actor.tenantId, actor.userId, key]
          )
        ).rows[0];
        if (!replayed) return null;
        if (replayed['request_digest'] !== requestDigest)
          throw marketFail.conflict(
            'The idempotency key belongs to a different selection request.'
          );
        const original = replayed['response'] as Record<string, unknown>;
        const originalSelection = original['selection'] as Record<string, unknown>;
        const current = (
          await database.query<QueryResultRow>(
            `SELECT selection_id, revision_id, digest FROM plugin_market_subject_bindings
             WHERE tenant_id=$1 AND subject_kind=$2 AND subject_id=$3`,
            [actor.tenantId, subject.kind, subject.id]
          )
        ).rows[0];
        const currentlyBound =
          current !== undefined &&
          current['selection_id'] === originalSelection['selectionId'] &&
          current['revision_id'] === originalSelection['revisionId'] &&
          current['digest'] === originalSelection['digest'];
        return { ...original, createdRevision: false, replay: true, currentlyBound };
      };
      const existingReplay = await readReplay(pool);
      if (existingReplay) return reply.send(existingReplay);
      const liveViews = options.pluginCatalog
        ? await options.pluginCatalog.listPlugins(
            {
              tenantId: actor.tenantId,
              userId: actor.userId,
              workspaceIds: [],
              includeAllScopes: false
            },
            0
          )
        : null;
      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [
          JSON.stringify(['market-selection-request', actor.tenantId, actor.userId, key])
        ]);
        const replayed = await readReplay(client);
        if (replayed) {
          await client.query('COMMIT');
          return reply.send(replayed);
        }
        await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [
          JSON.stringify(['market-selection-subject', actor.tenantId, subject.kind, subject.id])
        ]);
        const { resolved, snapshot } = await resolveSelection(
          actor.tenantId,
          actor.userId,
          record,
          client,
          liveViews
        );
        const ref = resolved['ref'] as ExactRef & { selectionId: string };
        const policyRef = resolved['policy'] as ExactRef & { policyId: string };
        const existing = await client.query<QueryResultRow>(
          `SELECT generation FROM plugin_market_subject_bindings
         WHERE tenant_id = $1 AND subject_kind = $2 AND subject_id = $3 FOR UPDATE`,
          [actor.tenantId, subject.kind, subject.id]
        );
        if (Number(existing.rows[0]?.['generation'] ?? 0) !== expectedVersion) {
          throw marketFail.conflict('The subject changed since the request.');
        }
        await client.query(
          `INSERT INTO plugin_market_selections
           (tenant_id, subject_kind, subject_id, selection_id, revision_id, digest, document, source_snapshot)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
          [
            actor.tenantId,
            subject.kind,
            subject.id,
            ref.selectionId,
            ref.revisionId,
            ref.digest,
            JSON.stringify(resolved),
            JSON.stringify(snapshot)
          ]
        );
        const generation = Number(existing.rows[0]?.['generation'] ?? 0) + 1;
        const binding = await client.query<QueryResultRow>(
          `INSERT INTO plugin_market_subject_bindings
           (tenant_id, subject_kind, subject_id, selection_id, revision_id, digest, generation, updated_at)
         VALUES ($1,$2,$3,$4,$5,$6,$7,now())
         ON CONFLICT (tenant_id, subject_kind, subject_id) DO UPDATE SET
           selection_id = EXCLUDED.selection_id, revision_id = EXCLUDED.revision_id,
           digest = EXCLUDED.digest, generation = EXCLUDED.generation, updated_at = now()
         RETURNING updated_at`,
          [
            actor.tenantId,
            subject.kind,
            subject.id,
            ref.selectionId,
            ref.revisionId,
            ref.digest,
            generation
          ]
        );
        const response = {
          selection: ref,
          policy: {
            policyId: policyRef.policyId,
            revisionId: policyRef.revisionId,
            digest: policyRef.digest
          },
          sourceSnapshot: snapshot,
          binding: {
            selection: ref,
            generation,
            updatedAt: new Date(String(binding.rows[0]?.['updated_at'])).toISOString()
          },
          createdRevision: true,
          replay: false,
          currentlyBound: true
        };
        await client.query(
          `INSERT INTO plugin_market_selection_requests
           (tenant_id,user_id,idempotency_key,request_digest,subject_kind,subject_id,
            selection_id,revision_id,digest,response)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,
          [
            actor.tenantId,
            actor.userId,
            key,
            requestDigest,
            subject.kind,
            subject.id,
            ref.selectionId,
            ref.revisionId,
            ref.digest,
            JSON.stringify(response)
          ]
        );
        await client.query('COMMIT');
        return reply.code(201).send(response);
      } catch (cause) {
        try {
          await client.query('ROLLBACK');
        } catch (rollbackError) {
          throw new AggregateError([cause, rollbackError], 'Selection rollback failed', {
            cause: rollbackError
          });
        }
        throw cause;
      } finally {
        client.release();
      }
    });

    scope.post('/api/v1/plugin-market/compositions/preview', async (request, reply) => {
      const actor = await requirePermission(request, 'agent.manage');
      const body = request.body;
      if (body === null || typeof body !== 'object')
        throw marketFail.invalid('A JSON request body is required.');
      const record = body as Record<string, unknown>;
      const subject = subjectOf({
        subjectKind: String((record['subject'] as Record<string, unknown>)?.['kind'] ?? ''),
        subjectId: String((record['subject'] as Record<string, unknown>)?.['id'] ?? '')
      });
      const selectionRef = record['selection'] as Record<string, unknown> | undefined;
      const ref = exactRef(
        {
          offerId: selectionRef?.['selectionId'],
          revisionId: selectionRef?.['revisionId'],
          digest: selectionRef?.['digest']
        },
        'selection'
      );
      const row = (
        await pool.query<QueryResultRow>(
          `SELECT document, source_snapshot FROM plugin_market_selections
         WHERE tenant_id = $1 AND subject_kind = $2 AND subject_id = $3
           AND selection_id = $4 AND revision_id = $5 AND digest = $6`,
          [actor.tenantId, subject.kind, subject.id, ref.offerId, ref.revisionId, ref.digest]
        )
      ).rows[0];
      if (!row) throw marketFail.notFound();
      const document = row['document'] as Record<string, unknown>;
      const snapshot = row['source_snapshot'] as Record<string, string>;
      return reply.send(savedCompositionPreview(document, snapshot));
    });
  });
}

/** The deterministic empty default policy for a subject with none stored. */
function defaultPolicy(consumerKind: string): Record<string, unknown> {
  const document = {
    schemaVersion: 'v1',
    ref: { policyId: `default-${consumerKind}`, revisionId: 'default', digest: 'pending' },
    consumerKind,
    slots: [],
    conflictRules: [],
    dependencyRules: []
  };
  return { ...document, ref: { ...document.ref, digest: digestOf(document) } };
}
