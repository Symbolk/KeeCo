/**
 * Tenant-scoped re-seal of stored provider credentials (P1 rotation closure).
 *
 * A master-key rotation keeps old rows readable through
 * `SecretsBox.previousMasterKeys`, so reads never break — but nothing moves the
 * ciphertext from the retired key to the active one, which means the retired
 * key can never actually be dropped. This is the enumeration half of that
 * migration: walk the tenant's providers, re-seal only the rows the credential
 * authority reports as stale, and leave everything else untouched.
 *
 * Boundaries this module keeps:
 *
 * - No crypto of its own. `ProviderCredentialResolver.reencrypt` is the only
 *   path from ciphertext to ciphertext, so there is still exactly one
 *   credential authority.
 * - Per-provider isolation. One unreadable row (tampered tag, key no longer
 *   configured) is reported as a typed failure and does not abort the batch —
 *   unlike `prepareRotation`, whose all-or-nothing contract belongs to a batch
 *   the operator has already proven readable.
 * - No material in the report. Failures carry the provider id and a stable
 *   classification only; the authority's own errors already name key slots,
 *   never keys or plaintext.
 * - Idempotent. A provider sealed by the active key is counted as `current`
 *   and never rewritten, so running this twice writes nothing the second time.
 *
 * Invocation is deliberately NOT wired here: a host calls this after a
 * rotation (or at boot) and decides whether a re-seal should also refresh its
 * governed route set — hence the optional `onResealed` hook.
 */

import type { ModelCatalogStore } from './catalog/port.js';
import type { ProviderCredentialResolver } from './credentials.js';

/** Stable failure classification; never material, never ciphertext. */
export type ProviderCredentialResealFailureReason =
  'credential_unreadable' | 'provider_gone' | 'store_failed';

export interface ProviderCredentialResealFailure {
  readonly providerId: string;
  readonly reason: ProviderCredentialResealFailureReason;
}

export interface ProviderCredentialResealReport {
  /** Providers the store returned across all pages. */
  readonly scanned: number;
  /** Providers rewritten under the active key by this run. */
  readonly resealed: number;
  /** Providers already sealed by the active key. */
  readonly current: number;
  /** Providers with no stored credential at all. */
  readonly withoutCredential: number;
  readonly failures: readonly ProviderCredentialResealFailure[];
}

export interface ProviderCredentialResealInput {
  readonly store: Pick<ModelCatalogStore, 'listProviders' | 'updateProvider'>;
  readonly credentials: Pick<ProviderCredentialResolver, 'needsReencryption' | 'reencrypt'>;
  readonly tenantId: string;
  /** Page size for the provider scan (default 100, clamped to 1..500). */
  readonly pageSize?: number;
  /** Fired once per rewritten provider; a host can refresh governed routes. */
  readonly onResealed?: (providerId: string) => void;
}

const DEFAULT_PAGE_SIZE = 100;
const MAX_PAGE_SIZE = 500;

/**
 * Re-seal every tenant provider whose ciphertext is not under the active key.
 * Never throws for a single provider; the caller decides what to do with
 * `failures` (a non-empty list means the retirement of the old key is
 * incomplete, not that the catalog is broken).
 */
export async function resealProviderCredentials(
  input: ProviderCredentialResealInput
): Promise<ProviderCredentialResealReport> {
  const pageSize = Math.min(MAX_PAGE_SIZE, Math.max(1, input.pageSize ?? DEFAULT_PAGE_SIZE));
  let scanned = 0;
  let resealed = 0;
  let current = 0;
  let withoutCredential = 0;
  const failures: ProviderCredentialResealFailure[] = [];

  // Offset paging over the store's stable (created_at, id) order. Re-sealing
  // rewrites `record`, never the ordering keys, so pages cannot skip or repeat
  // a provider because of this loop's own writes.
  for (let offset = 0; ; offset += pageSize) {
    const providers = await input.store.listProviders(input.tenantId, {
      page: { limit: pageSize, offset }
    });
    for (const provider of providers) {
      scanned += 1;
      if (!provider.credentialRef) {
        withoutCredential += 1;
        continue;
      }
      if (!input.credentials.needsReencryption(provider)) {
        current += 1;
        continue;
      }
      let next: string;
      try {
        next = input.credentials.reencrypt(provider);
      } catch {
        failures.push({ providerId: provider.id, reason: 'credential_unreadable' });
        continue;
      }
      try {
        // System scope: no owner filter, so an operator rotation is not
        // blocked by which account owns the row.
        const updated = await input.store.updateProvider(input.tenantId, provider.id, {
          credentialRef: next,
          expectedConnection: { baseUrl: provider.baseUrl, credentialRef: provider.credentialRef }
        });
        if (updated === null) {
          failures.push({ providerId: provider.id, reason: 'provider_gone' });
          continue;
        }
      } catch {
        failures.push({ providerId: provider.id, reason: 'store_failed' });
        continue;
      }
      resealed += 1;
      input.onResealed?.(provider.id);
    }
    if (providers.length < pageSize) break;
  }

  return { scanned, resealed, current, withoutCredential, failures };
}
