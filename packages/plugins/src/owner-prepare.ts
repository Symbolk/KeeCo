import type { Context } from '@keeco/cordis';
import type { Composition } from './mount.js';
import { disposePublishedComposition } from './owner-release.js';
import {
  PublishedPreparationCleanupError,
  preparePublishedComposition,
  type TrustedPublishedModule
} from './prepare.js';
import type {
  CompositionArtifactVerifier,
  CompositionOwnerClaim,
  CompositionOwnerRole,
  CompositionPublicationStore
} from './publication.js';

export interface PreparedCompositionOwner {
  readonly claim: CompositionOwnerClaim;
  readonly composition: Composition;
  /** Mounted fibers by entry id — the single instances consumers read services from (B01). */
  readonly fibers: ReadonlyMap<string, import('@keeco/cordis').Fiber>;
  /** A lost lease is fenced by the store and cannot be revived in this session. */
  readonly leaseLost: boolean;
  /** Call only after the entire execution service using this composition is ready. */
  acknowledgeReady(): Promise<boolean>;
  /** False leaves the composition mounted while its bound Runs still need it. */
  dispose(afterFence?: () => Promise<void>): Promise<boolean>;
}

/** Claim and activate exact compiled code; the caller owns final readiness. */
export async function prepareOwnedPublishedComposition(options: {
  store: CompositionPublicationStore;
  context: Context;
  scope: string;
  publicationId: string;
  ownerId: string;
  role?: CompositionOwnerRole;
  leaseTtlMs: number;
  modules: readonly TrustedPublishedModule[];
  verifyArtifact: CompositionArtifactVerifier;
  onLeaseLost?: () => void;
}): Promise<PreparedCompositionOwner> {
  const { store } = options;
  const profile = await store.get(options.publicationId);
  if (!profile) throw new Error('Unknown composition publication');
  const claim = await store.claim(
    options.scope,
    profile.publicationId,
    options.ownerId,
    new Date(),
    options.leaseTtlMs,
    options.role ?? 'worker'
  );
  let leaseLost = false;
  let stopped = false;
  let renewal: Promise<void> | null = null;
  let timer: ReturnType<typeof setTimeout> | null = null;
  const intervalMs = Math.max(250, Math.floor(options.leaseTtlMs / 3));
  const schedule = () => {
    if (stopped || leaseLost) return;
    timer = setTimeout(() => {
      renewal = (async () => {
        try {
          if (!(await store.renew(claim, new Date(), options.leaseTtlMs))) {
            leaseLost = true;
            options.onLeaseLost?.();
          }
        } catch {
          // Transient storage failure is retried. Dispatch still checks the
          // owner row in PostgreSQL, so an uncertain lease grants no work.
        } finally {
          renewal = null;
          schedule();
        }
      })();
    }, intervalMs);
    timer.unref?.();
  };
  const stopRenewal = async () => {
    stopped = true;
    if (timer) clearTimeout(timer);
    await renewal;
  };
  schedule();

  let candidate: Awaited<ReturnType<typeof preparePublishedComposition>>;
  try {
    candidate = await preparePublishedComposition(
      options.context,
      profile,
      options.modules,
      options.verifyArtifact,
      options.role ?? 'worker'
    );
  } catch (cause) {
    await stopRenewal();
    try {
      if (cause instanceof PublishedPreparationCleanupError) {
        if (!(await store.releaseFailed(claim)))
          throw new Error('Failed composition cleanup was not recorded', { cause });
      } else {
        if (!(await store.beginRelease(claim, new Date())))
          throw new Error('Failed composition claim could not be fenced', { cause });
        if (!(await store.released(claim, new Date())))
          throw new Error('Failed composition claim was not released', { cause });
      }
    } catch (receiptError) {
      throw new AggregateError(
        [cause, receiptError],
        'Published composition preparation and owner recovery both failed',
        { cause: receiptError }
      );
    }
    throw cause;
  }

  let acknowledged = false;
  let acknowledging: Promise<boolean> | null = null;
  let released = false;
  let closing: Promise<boolean> | null = null;
  return {
    claim,
    composition: candidate.composition,
    fibers: candidate.fibers,
    get leaseLost() {
      return leaseLost;
    },
    async acknowledgeReady() {
      if (leaseLost || closing) return false;
      if (acknowledged) return store.isReady(claim, new Date());
      if (acknowledging) return acknowledging;
      acknowledging = store
        .ready(claim, new Date())
        .then((ready) => {
          if (ready) acknowledged = true;
          return ready;
        })
        .finally(() => {
          acknowledging = null;
        });
      return acknowledging;
    },
    dispose(afterFence) {
      if (released) return Promise.resolve(true);
      if (closing) return closing;
      const attempt = disposePublishedComposition(
        store,
        claim,
        candidate.composition,
        afterFence
      ).then(async (confirmed) => {
        if (confirmed) {
          released = true;
          await stopRenewal();
        }
        return confirmed;
      });
      closing = attempt.finally(() => {
        closing = null;
      });
      return closing;
    }
  };
}
