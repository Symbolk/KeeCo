import { isDataSourceCandidate } from './local-data-model-sources.js';
import {
  authorizeSessionMaintenanceEvidenceCopy,
  assertSessionMaintenanceRequestScope,
  assertSessionMaintenanceEvidenceScope,
  type SessionEvidenceLineagePorts,
  type SessionEvidenceOptions,
  type SessionMaintenanceSourceAuthorizer
} from '@keeco/execution-plane';
import { withDomainHistoryEvidence } from './local-domain-history-evidence.js';

/** Route original Data receipts and their verified copies through the same
 * Session reader. The Data owner still checks the original binding, sources
 * and current access; a copied page never creates a new resource grant. */
export function withDataHistoryEvidence(
  fallback: SessionEvidenceOptions['authorizeSources'],
  authorizeData: SessionEvidenceOptions['authorizeSources'],
  lineage: SessionEvidenceLineagePorts
): SessionEvidenceOptions['authorizeSources'] {
  return withDomainHistoryEvidence(
    fallback,
    authorizeData,
    lineage,
    (tool) => isDataSourceCandidate(tool),
    'data_history'
  );
}

/** Maintenance follows the same original receipts under its current owner and
 * reader lifetime. The source Run is lineage evidence, never an access Run. */
export function withDataMaintenanceEvidence(
  fallback: SessionMaintenanceSourceAuthorizer,
  authorizeData: SessionMaintenanceSourceAuthorizer,
  lineage: SessionEvidenceLineagePorts
): SessionMaintenanceSourceAuthorizer {
  return async (request, evidence, signal, sourceScope, ancestry) => {
    const assertCurrent = () => {
      signal?.throwIfAborted();
      assertSessionMaintenanceRequestScope(sourceScope, request);
      evidence.forEach((entry) =>
        assertSessionMaintenanceEvidenceScope(sourceScope, request, entry)
      );
    };
    assertCurrent();
    const copies: (typeof evidence)[number][] = [];
    const results: (boolean | 'unsupported')[] = evidence.map(() => 'unsupported');
    const data = evidence.flatMap((entry, index) =>
      isDataSourceCandidate(entry.tool) ? [{ entry, index }] : []
    );
    if (data.length) {
      const decisions = await authorizeData(
        request,
        data.map(({ entry }) => entry),
        signal,
        sourceScope,
        ancestry
      );
      assertCurrent();
      if (decisions.length !== data.length) throw new Error('data_history_router_incomplete');
      data.forEach(({ index }, position) => {
        results[index] = decisions[position]!;
      });
    }
    // Only revalidate grants issued by Data itself; fallback decisions belong
    // to the owner that classified and authorized the application.
    const admittedData = data.filter(({ index }) => results[index] === true);
    const other: { entry: (typeof evidence)[number]; index: number }[] = [];
    for (let index = 0; index < evidence.length; index++) {
      const entry = evidence[index]!;
      if (isDataSourceCandidate(entry.tool) && results[index] !== 'unsupported') continue;
      if (['agent.result', 'session.evidence.read'].includes(entry.tool)) {
        results[index] = await authorizeSessionMaintenanceEvidenceCopy(
          request,
          entry,
          lineage,
          (tool) => isDataSourceCandidate(tool),
          signal,
          sourceScope,
          ancestry
        );
        assertCurrent();
        // The complete helper already checks a sole copy; no other source
        // can change its authority before this router returns synchronously.
        if (results[index] === true && evidence.length > 1) copies.push(entry);
        if (results[index] !== 'unsupported') continue;
      }
      other.push({ entry, index });
    }
    if (other.length) {
      const decisions = await fallback(
        request,
        other.map(({ entry }) => entry),
        signal,
        sourceScope,
        ancestry
      );
      assertCurrent();
      if (decisions.length !== other.length) throw new Error('data_history_router_incomplete');
      other.forEach(({ index }, position) => {
        results[index] = decisions[position]!;
      });
    }
    // Nested copies accepted here can belong to another domain. Its current
    // authority may change while the remaining fallback sources are read.
    for (const entry of copies) {
      assertCurrent();
      if (
        (await authorizeSessionMaintenanceEvidenceCopy(
          request,
          entry,
          lineage,
          (tool) => isDataSourceCandidate(tool),
          signal,
          sourceScope,
          ancestry
        )) !== true
      )
        throw new Error('data_history_source_changed');
      assertCurrent();
    }
    // Direct Data can precede another domain or a copied source in this batch.
    // Revisit its original owner after those awaits; an earlier allow is not
    // authority to return bytes after the application or source was revoked.
    if (admittedData.length && (other.length || copies.length)) {
      const decisions = await authorizeData(
        request,
        admittedData.map(({ entry }) => entry),
        signal,
        sourceScope,
        ancestry
      );
      assertCurrent();
      if (decisions.length !== admittedData.length)
        throw new Error('data_history_router_incomplete');
      if (decisions.some((decision) => decision !== true))
        throw new Error('data_history_source_changed');
    }
    assertCurrent();
    return results;
  };
}
