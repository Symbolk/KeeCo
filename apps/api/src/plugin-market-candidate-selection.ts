import type { PluginCatalog, PluginProviderSelectionInput } from '@keeco/plugins/builtin/agents';
import type { Pool } from 'pg';
import { reconcileAgentMarketOffers } from './plugin-market-agent-offers.js';
import { digestOf, isDigest } from './plugin-market-shared.js';

export class MarketSelectionError extends Error {
  constructor(
    readonly code:
      | 'plugin_market_selection_invalid'
      | 'plugin_market_selection_not_found'
      | 'plugin_market_selection_unavailable',
    message: string,
    readonly status: number
  ) {
    super(message);
  }
}

interface MarketSelectionRef {
  selectionId: string;
  revisionId: string;
  digest: string;
}

function selectionRef(body: unknown): MarketSelectionRef {
  const selection = (body as { selection?: unknown } | null)?.selection;
  if (!selection || typeof selection !== 'object' || Array.isArray(selection))
    throw new MarketSelectionError(
      'plugin_market_selection_invalid',
      'Exact market selection is required.',
      400
    );
  const value = selection as Record<string, unknown>;
  const selectionId = value['selectionId'];
  const revisionId = value['revisionId'];
  const digest = value['digest'];
  if (
    typeof selectionId !== 'string' ||
    !selectionId.trim() ||
    typeof revisionId !== 'string' ||
    !revisionId.trim() ||
    typeof digest !== 'string' ||
    !isDigest(digest)
  )
    throw new MarketSelectionError(
      'plugin_market_selection_invalid',
      'Exact market selection is invalid.',
      400
    );
  return { selectionId, revisionId, digest };
}

function selectedOfferRefs(
  document: Record<string, unknown>,
  kind: 'agent' | 'workflow',
  subjectId: string
): Array<{ bindingId: string; offerId: string; revisionId: string; digest: string }> {
  const subject = document['subject'] as Record<string, unknown> | undefined;
  const slots = document['slots'];
  if (subject?.['kind'] !== kind || subject['id'] !== subjectId || !Array.isArray(slots))
    throw new MarketSelectionError(
      'plugin_market_selection_invalid',
      'Market selection subject is invalid.',
      400
    );
  const selected: Array<{
    bindingId: string;
    offerId: string;
    revisionId: string;
    digest: string;
  }> = [];
  const bindings = new Set<string>();
  for (const rawSlot of slots) {
    if (!rawSlot || typeof rawSlot !== 'object')
      throw new MarketSelectionError(
        'plugin_market_selection_invalid',
        'Market selection slot is invalid.',
        400
      );
    const slot = rawSlot as Record<string, unknown>;
    const bindingId = slot['slotId'];
    const entries = slot['selections'];
    if (
      typeof bindingId !== 'string' ||
      !bindingId.trim() ||
      bindings.has(bindingId) ||
      !Array.isArray(entries) ||
      entries.length > 1
    )
      throw new MarketSelectionError(
        'plugin_market_selection_invalid',
        'Each candidate binding needs one unique market slot.',
        400
      );
    bindings.add(bindingId);
    for (const entry of entries) {
      const ref = (entry as Record<string, unknown> | null)?.['offer'] as
        Record<string, unknown> | undefined;
      if (
        !ref ||
        typeof ref['offerId'] !== 'string' ||
        typeof ref['revisionId'] !== 'string' ||
        typeof ref['digest'] !== 'string' ||
        !isDigest(ref['digest'])
      )
        throw new MarketSelectionError(
          'plugin_market_selection_invalid',
          'Market selection offer reference is invalid.',
          400
        );
      selected.push({
        bindingId,
        offerId: ref['offerId'],
        revisionId: ref['revisionId'],
        digest: ref['digest']
      });
    }
  }
  return selected;
}

/** Translate a saved exact market choice into current installation pins. */
export async function marketCandidateSelections(options: {
  pool: Pool;
  catalog: PluginCatalog;
  tenantId: string;
  userId: string;
  subject: { kind: 'agent' | 'workflow'; id: string };
  body: unknown;
}): Promise<PluginProviderSelectionInput[]> {
  const { pool, catalog, tenantId, userId, subject } = options;
  const ref = selectionRef(options.body);
  const saved = (
    await pool.query<{
      document: Record<string, unknown>;
      source_snapshot: Record<string, unknown>;
    }>(
      `SELECT document, source_snapshot FROM plugin_market_selections
       WHERE tenant_id=$1 AND subject_kind=$2 AND subject_id=$3
         AND selection_id=$4 AND revision_id=$5 AND digest=$6`,
      [tenantId, subject.kind, subject.id, ref.selectionId, ref.revisionId, ref.digest]
    )
  ).rows[0];
  if (!saved)
    throw new MarketSelectionError(
      'plugin_market_selection_not_found',
      'Exact market selection was not found.',
      404
    );
  const document = saved.document;
  const savedRef = document['ref'] as Record<string, unknown> | undefined;
  const pendingDocument = {
    ...document,
    ref: { selectionId: ref.selectionId, revisionId: ref.revisionId, digest: 'pending' }
  };
  if (
    savedRef?.['selectionId'] !== ref.selectionId ||
    savedRef['revisionId'] !== ref.revisionId ||
    savedRef['digest'] !== ref.digest ||
    digestOf(pendingDocument) !== ref.digest ||
    digestOf(saved.source_snapshot) !== digestOf(document['sourceSnapshot'])
  )
    throw new MarketSelectionError(
      'plugin_market_selection_invalid',
      'Stored market selection integrity check failed.',
      400
    );
  const selected = selectedOfferRefs(document, subject.kind, subject.id);
  const active = await reconcileAgentMarketOffers({ pool, catalog, tenantId, userId });
  return selected.map((entry) => {
    const offer = active.get(entry.offerId);
    if (!offer || offer.ref.revisionId !== entry.revisionId || offer.ref.digest !== entry.digest)
      throw new MarketSelectionError(
        'plugin_market_selection_unavailable',
        'A selected market offer is no longer available.',
        409
      );
    return {
      bindingId: entry.bindingId,
      package: {
        installationHandle: offer.view.installationHandle,
        projectionDigest: offer.view.projectionDigest,
        componentKey: offer.view.componentKey,
        definitionRevisionDigest: offer.view.definitionRevisionDigest
      }
    };
  });
}
