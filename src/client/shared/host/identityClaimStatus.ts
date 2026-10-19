/**
 * Identity-claim read wiring (A05 render surface, 2026-10-18).
 *
 * `GET /api/v1/connections/identity-claim` (A01 route, interfaces.md §9.7;
 * frozen DTO `identityClaimStateSchema`). The route answers three ways and
 * they are three different facts:
 *   - 401: anonymous. The claim view belongs to the session's own identity,
 *     so there is nothing to render — never "unclaimed".
 *   - 503 `account_claim_state_unavailable`: the host is bootstrapped but
 *     cannot derive the claim state yet. Rendered as an unavailable view, not
 *     as an unclaimed host.
 *   - 200: the frozen facts, parsed strictly. A drifted payload is not
 *     rendered at all.
 *
 * A missing route (404 on a node that does not assemble this surface) renders
 * nothing, matching the connections rule. Display only: this module never
 * claims, merges or decides identity.
 */

import { useQuery } from '@tanstack/react-query';
import { identityClaimStateSchema, type IdentityClaimState } from '@keeco/contracts';
import { apiRequest } from '@keeco/shared/api/client';
import { ApiError } from '@keeco/shared/api';
import type { IdentityClaimView } from './connectionView';

export const IDENTITY_CLAIM_PATH = '/api/v1/connections/identity-claim';
export const IDENTITY_CLAIM_UNAVAILABLE = 'account_claim_state_unavailable';

/** Strict boundary: a drifted claim payload is rejected whole. */
export function parseIdentityClaim(value: unknown): IdentityClaimState {
  const parsed = identityClaimStateSchema.safeParse(value);
  if (!parsed.success) throw new Error('identity_claim_view_invalid');
  return parsed.data;
}

export function identityClaimFacts(state: IdentityClaimState): IdentityClaimView {
  return {
    kind: 'facts',
    state: state.state,
    claimable: state.claimable,
    blockers: state.blockers
  };
}

/**
 * The typed 503 code, or null when this response is not that refusal. The body
 * is `{ error: { code, message } }`; anything else keeps its own error path.
 */
function unavailableCode(error: ApiError): string | null {
  if (error.status !== 503) return null;
  const body = error.body;
  if (body === null || typeof body !== 'object') return null;
  const nested = (body as { error?: unknown }).error;
  if (nested === null || typeof nested !== 'object') return null;
  const code = (nested as { code?: unknown }).code;
  return typeof code === 'string' && code.length > 0 ? code : null;
}

/**
 * Maps a failed read to what the page may render: null for "nothing to show"
 * (anonymous session or no such route), the unavailable view for the typed
 * 503, and a rethrow for anything else so the page reports a load failure
 * instead of inventing a claim state.
 */
export function identityClaimViewFromError(error: unknown): IdentityClaimView | null {
  if (!(error instanceof ApiError)) throw error;
  if (error.status === 401 || error.status === 404) return null;
  const code = unavailableCode(error);
  if (code !== null) return { kind: 'unavailable', code };
  throw error;
}

/**
 * Reads this host's identity-claim view. Resolves to null when there is
 * nothing to render (anonymous session or no such route); a 503 with the typed
 * code becomes the unavailable view; every other failure stays an error so the
 * page can say it could not load rather than invent a state.
 */
export function useIdentityClaim(enabled: boolean) {
  return useQuery<IdentityClaimView | null>({
    queryKey: ['identity-claim-view'],
    enabled,
    retry: false,
    staleTime: 15_000,
    refetchOnWindowFocus: true,
    queryFn: async ({ signal }: { signal: AbortSignal }) => {
      try {
        const raw = await apiRequest<unknown>(IDENTITY_CLAIM_PATH, { signal });
        return identityClaimFacts(parseIdentityClaim(raw));
      } catch (error) {
        return identityClaimViewFromError(error);
      }
    }
  });
}
