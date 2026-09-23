import type { FastifyInstance, FastifyRequest } from 'fastify';
import type { Pool, QueryResultRow } from 'pg';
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

function subjectOf(query: Record<string, string>): { kind: string; id: string } {
  const kind = query['subjectKind'] ?? '';
  const id = query['subjectId'] ?? '';
  if ((kind !== 'agent' && kind !== 'workflow') || id.trim() === '') {
    throw marketFail.invalid('Plugin subject is invalid.');
  }
  return { kind, id: id.trim() };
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
      const hasNext = rows.length > pageSize;
      const page = hasNext ? rows.slice(0, pageSize) : rows;
      const last = page.at(-1);
      return reply.send({
        items: page.map((row) => ({
          display: row['display'],
          latestKnown: {
            offerId: row['offer_id'],
            revisionId: row['latest_revision_id'],
            digest: row['latest_digest']
          },
          source: row['source'],
          contract: row['contract'],
          assemblyClass: row['assembly_class'],
          createdAt: new Date(String(row['created_at'])).toISOString()
        })),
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
      const result = await pool.query<QueryResultRow>(
        `SELECT document, created_at FROM plugin_market_offer_revisions
       WHERE tenant_id = $1 AND offer_id = $2 AND revision_id = $3 AND digest = $4`,
        [actor.tenantId, ref.offerId, ref.revisionId, ref.digest]
      );
      const row = result.rows[0];
      if (!row) throw marketFail.notFound();
      return reply.send({
        offer: row['document'],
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
      body: Record<string, unknown>
    ): Promise<{ resolved: Record<string, unknown>; snapshot: Record<string, unknown> }> => {
      const subject = body['subject'];
      if (subject === null || typeof subject !== 'object')
        throw marketFail.invalid('Plugin subject is invalid.');
      const subjectRecord = subject as Record<string, unknown>;
      const kind = subjectRecord['kind'];
      const subjectId = subjectRecord['id'];
      if ((kind !== 'agent' && kind !== 'workflow') || typeof subjectId !== 'string') {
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
      const policyRow = (
        await pool.query<QueryResultRow>(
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
          await pool.query<QueryResultRow>(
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
        if (typeof slotId !== 'string') throw marketFail.invalid('Slot intent is invalid.');
        bySlot.set(slotId, intent);
      }
      const violations: Array<Record<string, unknown>> = [];
      const resolvedSlots: Array<Record<string, unknown>> = [];
      const loadOffer = async (ref: unknown): Promise<QueryResultRow | undefined> => {
        const exact = exactRef(ref, 'offer');
        return (
          await pool.query<QueryResultRow>(
            `SELECT document FROM plugin_market_offer_revisions
           WHERE tenant_id = $1 AND offer_id = $2 AND revision_id = $3 AND digest = $4`,
            [tenantId, exact.offerId, exact.revisionId, exact.digest]
          )
        ).rows[0];
      };
      const selectedPairs: Array<{ slotId: string; ref: ExactRef; reason: string }> = [];
      for (const slot of policyDocument.slots ?? []) {
        const slotId = String(slot['slotId'] ?? '');
        const mode = bySlot.get(slotId)?.['mode'] ?? 'inherit';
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
            const row = await loadOffer(ref);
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
            const row = await loadOffer(ref);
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
        const min = Number(slot['minSelections'] ?? 0);
        const max = Number(slot['maxSelections'] ?? 0);
        if (chosen.length < min) {
          violations.push({
            code: 'cardinality',
            slotId,
            message: 'The slot needs more selections.'
          });
        }
        if (max > 0 && chosen.length > max) {
          violations.push({
            code: 'cardinality',
            slotId,
            message: 'The slot allows fewer selections.'
          });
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
      // conflict rules: both sides selected → violation
      const selectedKeys = new Set(
        selectedPairs.map(
          (pair) =>
            `${pair.slotId}\u0000${pair.ref.offerId}\u0000${pair.ref.revisionId}\u0000${pair.ref.digest}`
        )
      );
      for (const rule of policyDocument.conflictRules ?? []) {
        const left = rule['left'] as Record<string, unknown> | undefined;
        const right = rule['right'] as Record<string, unknown> | undefined;
        const keyOf = (target: Record<string, unknown> | undefined): string => {
          const slotId = String(target?.['slotId'] ?? '');
          const offer = target?.['offer'] as Record<string, unknown> | undefined;
          return `${slotId}\u0000${offer?.['offerId']}\u0000${offer?.['revisionId']}\u0000${offer?.['digest']}`;
        };
        if (selectedKeys.has(keyOf(left)) && selectedKeys.has(keyOf(right))) {
          violations.push({
            code: 'conflict',
            ruleId: String(rule['ruleId'] ?? ''),
            message: 'The selection violates a conflict rule.'
          });
        }
      }
      // dependency rules: selected without requires
      for (const rule of policyDocument.dependencyRules ?? []) {
        const selected = rule['selected'] as Record<string, unknown> | undefined;
        const requires = rule['requires'] as Record<string, unknown> | undefined;
        const keyOf = (target: Record<string, unknown> | undefined): string => {
          const slotId = String(target?.['slotId'] ?? '');
          const offer = target?.['offer'] as Record<string, unknown> | undefined;
          return `${slotId}\u0000${offer?.['offerId']}\u0000${offer?.['revisionId']}\u0000${offer?.['digest']}`;
        };
        const autoSelect = rule['autoSelect'] === true;
        if (selectedKeys.has(keyOf(selected))) {
          if (selectedKeys.has(keyOf(requires))) continue;
          if (autoSelect && requires) {
            const slotId = String(requires['slotId'] ?? '');
            const ref = exactRef(requires['offer'], 'offer');
            const row = await loadOffer(ref);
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
            if (slot) {
              (slot['selections'] as unknown[]).push(selection);
            } else {
              resolvedSlots.push({ slotId, mode: 'inherit', selections: [selection] });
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
      if (violations.length > 0)
        throw marketFail.selection(
          violations,
          'The plugin selection violates its effective policy.'
        );
      const selectionId = newId('sel');
      const revisionId = newId('rev');
      const resolved = {
        schemaVersion: 'v1',
        ref: { selectionId, revisionId, digest: 'pending' },
        subject: { kind, id: subjectId },
        policy: { policyId: policy.offerId, revisionId: policy.revisionId, digest: policy.digest },
        sourceSnapshot: { revisionId: 'pending', digest: 'pending' },
        slots: resolvedSlots
      };
      const digest = digestOf(resolved);
      resolved['ref'] = { selectionId, revisionId, digest };
      const snapshot = { revisionId: policy.revisionId, digest: policy.digest };
      resolved['sourceSnapshot'] = snapshot;
      return { resolved, snapshot };
    };

    scope.post('/api/v1/plugin-market/selections/preview', async (request, reply) => {
      const actor = await requirePermission(request, 'agent.manage');
      const body = request.body;
      if (body === null || typeof body !== 'object')
        throw marketFail.invalid('A JSON request body is required.');
      const { resolved, snapshot } = await resolveSelection(
        actor.tenantId,
        body as Record<string, unknown>
      );
      return reply.send({ selection: resolved, snapshot });
    });

    scope.post('/api/v1/plugin-market/selections', async (request, reply) => {
      const actor = await requirePermission(request, 'agent.manage');
      const key = (request.headers['idempotency-key'] as string | undefined)?.trim() ?? '';
      if (key === '' || key.length > 256) throw marketFail.idempotency();
      const body = request.body;
      if (body === null || typeof body !== 'object')
        throw marketFail.invalid('A JSON request body is required.');
      const record = body as Record<string, unknown>;
      const { resolved, snapshot } = await resolveSelection(actor.tenantId, record);
      const ref = resolved['ref'] as ExactRef & { selectionId: string };
      const subject = resolved['subject'] as { kind: string; id: string };
      const policyRef = resolved['policy'] as ExactRef & { policyId: string };
      const expectedVersion = record['expectedSubjectVersion'];
      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        const existing = await client.query<QueryResultRow>(
          `SELECT generation FROM plugin_market_subject_bindings
         WHERE tenant_id = $1 AND subject_kind = $2 AND subject_id = $3 FOR UPDATE`,
          [actor.tenantId, subject.kind, subject.id]
        );
        if (
          typeof expectedVersion === 'number' &&
          expectedVersion > 0 &&
          Number(existing.rows[0]?.['generation'] ?? 0) !== expectedVersion
        ) {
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
        await client.query(
          `INSERT INTO plugin_market_subject_bindings
           (tenant_id, subject_kind, subject_id, selection_id, revision_id, digest, generation, updated_at)
         VALUES ($1,$2,$3,$4,$5,$6,$7,now())
         ON CONFLICT (tenant_id, subject_kind, subject_id) DO UPDATE SET
           selection_id = EXCLUDED.selection_id, revision_id = EXCLUDED.revision_id,
           digest = EXCLUDED.digest, generation = EXCLUDED.generation, updated_at = now()`,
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
        await client.query('COMMIT');
        return reply.code(201).send({
          selection: ref,
          policy: {
            policyId: policyRef.policyId,
            revisionId: policyRef.revisionId,
            digest: policyRef.digest
          },
          sourceSnapshot: snapshot,
          binding: { selection: ref, generation, updatedAt: new Date().toISOString() },
          createdRevision: true,
          replay: false,
          currentlyBound: true
        });
      } catch (error) {
        await client.query('ROLLBACK').catch(() => undefined);
        throw error;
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
      const selectionRef = record['selection'] as Record<string, unknown>;
      const ref = exactRef(
        {
          offerId: selectionRef['selectionId'],
          revisionId: selectionRef['revisionId'],
          digest: selectionRef['digest']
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
      const composition = {
        selection: document['ref'],
        policy: document['policy'],
        slots: document['slots']
      };
      const compositionDigest = digestOf(composition);
      return reply.send({
        selection: document['ref'],
        policy: document['policy'],
        sourceSnapshot: snapshot,
        compositionDigest,
        structuralRevisionId: newId('struct'),
        structuralRevisionDigest: digestOf({ compositionDigest, kind: 'structural' }),
        executionPlanId: newId('plan'),
        executionPlanRevision: 1,
        executionPlanDigest: digestOf({ compositionDigest, kind: 'execution' }),
        violations: []
      });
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
