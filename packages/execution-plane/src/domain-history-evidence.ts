import {
  authorizeSessionEvidenceCopy,
  type SessionEvidenceLineagePorts
} from './memory-evidence-lineage.js';
import type { SessionEvidenceOptions } from './session-evidence.js';

/** Domain owners and their copied receipts share the original Session lineage.
 * A successful copy never replaces its source permission or receipt checks. */
export function withDomainHistoryEvidence(
  fallback: SessionEvidenceOptions['authorizeSources'],
  authorizeDomain: SessionEvidenceOptions['authorizeSources'],
  lineage: SessionEvidenceLineagePorts,
  acceptsSource: (tool: string) => boolean,
  errorPrefix: string
): SessionEvidenceOptions['authorizeSources'] {
  return async (run, evidence, signal, ancestry, sourceScope) => {
    signal?.throwIfAborted();
    const copies: (typeof evidence)[number][] = [];
    const results: (boolean | 'unsupported')[] = evidence.map(() => 'unsupported');
    const owned = evidence.flatMap((entry, index) =>
      acceptsSource(entry.tool) ? [{ entry, index }] : []
    );
    if (owned.length) {
      const decisions = await authorizeDomain(
        run,
        owned.map(({ entry }) => entry),
        signal,
        ancestry,
        sourceScope
      );
      if (decisions.length !== owned.length) throw new Error(`${errorPrefix}_router_incomplete`);
      owned.forEach(({ index }, position) => {
        results[index] = decisions[position]!;
      });
    }
    // Remember this owner's decisions before another owner fills unsupported
    // entries. A fallback grant must be revalidated by its actual owner.
    const admitted = owned.filter(({ index }) => results[index] === true);
    const other: { entry: (typeof evidence)[number]; index: number }[] = [];
    for (let index = 0; index < evidence.length; index++) {
      const entry = evidence[index]!;
      // A broad App dispatch namespace needs its package owner to classify it.
      // Unsupported classification grants nothing and must reach the next owner.
      if (acceptsSource(entry.tool) && results[index] !== 'unsupported') continue;
      if (['agent.result', 'session.evidence.read'].includes(entry.tool)) {
        results[index] = await authorizeSessionEvidenceCopy(
          run,
          entry,
          lineage,
          acceptsSource,
          signal,
          ancestry
        );
        if (results[index] === true) copies.push(entry);
        if (results[index] !== 'unsupported') continue;
      }
      other.push({ entry, index });
    }
    if (other.length) {
      const decisions = await fallback(
        run,
        other.map(({ entry }) => entry),
        signal,
        ancestry,
        sourceScope
      );
      if (decisions.length !== other.length) throw new Error(`${errorPrefix}_router_incomplete`);
      other.forEach(({ index }, position) => {
        results[index] = decisions[position]!;
      });
    }
    if (admitted.length && (other.length || copies.length)) {
      const decisions = await authorizeDomain(
        run,
        admitted.map(({ entry }) => entry),
        signal,
        ancestry,
        sourceScope
      );
      if (decisions.length !== admitted.length) throw new Error(`${errorPrefix}_router_incomplete`);
      if (decisions.some((decision) => decision !== true))
        throw new Error(`${errorPrefix}_source_changed`);
    }
    // Direct-source tail validation also awaits the resource owner. Copies
    // must be rechecked after it; a sole copy has no later source to cross.
    if (evidence.length > 1) {
      for (const entry of copies) {
        signal?.throwIfAborted();
        if (
          (await authorizeSessionEvidenceCopy(
            run,
            entry,
            lineage,
            acceptsSource,
            signal,
            ancestry
          )) !== true
        )
          throw new Error(`${errorPrefix}_source_changed`);
      }
    }
    signal?.throwIfAborted();
    return results;
  };
}
