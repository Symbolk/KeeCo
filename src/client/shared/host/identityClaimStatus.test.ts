import { describe, expect, it } from 'vitest';
import { ApiError } from '@keeco/shared/api';
import {
  identityClaimFacts,
  identityClaimViewFromError,
  parseIdentityClaim
} from './identityClaimStatus';

/**
 * The identity-claim read face has three honest outcomes: frozen facts, "no row
 * to render" (anonymous or no such route), and the typed 503 unavailable view.
 * The last one must never collapse into `unclaimed` — these assertions pin that.
 */

const payload = {
  state: 'unclaimed' as const,
  localDefaultId: 'local-1',
  claimable: true,
  blockers: [] as string[]
};

describe('identity claim parsing', () => {
  it('accepts the frozen route payload', () => {
    expect(parseIdentityClaim(payload)).toEqual(payload);
  });

  it('rejects a drifted payload whole', () => {
    expect(() => parseIdentityClaim({ state: 'online' })).toThrow('identity_claim_view_invalid');
    expect(() => parseIdentityClaim({ ...payload, extra: 1 })).toThrow(
      'identity_claim_view_invalid'
    );
    expect(() => parseIdentityClaim(null)).toThrow('identity_claim_view_invalid');
  });
});

describe('identity claim failure mapping', () => {
  it('renders nothing for an anonymous session', () => {
    expect(identityClaimViewFromError(new ApiError(401, 'unauthorized'))).toBeNull();
  });

  it('renders nothing when the node does not assemble the route', () => {
    expect(identityClaimViewFromError(new ApiError(404, 'not found'))).toBeNull();
  });

  it('maps the typed 503 to an unavailable view, never to unclaimed', () => {
    const view = identityClaimViewFromError(
      new ApiError(503, 'unavailable', {
        error: { code: 'account_claim_state_unavailable', message: 'not composed yet' }
      })
    );
    expect(view).toEqual({ kind: 'unavailable', code: 'account_claim_state_unavailable' });
  });

  it('does not treat an untyped 503 as the claim-view refusal', () => {
    expect(() => identityClaimViewFromError(new ApiError(503, 'unavailable'))).toThrow(
      'unavailable'
    );
  });

  it('keeps other failures as errors so the page can report them', () => {
    expect(() => identityClaimViewFromError(new ApiError(500, 'boom'))).toThrow('boom');
    expect(() => identityClaimViewFromError(new Error('network failed'))).toThrow('network failed');
  });
});

describe('identity claim view', () => {
  it('copies the frozen facts and drops the local id (rows carry their own key)', () => {
    expect(identityClaimFacts(payload)).toEqual({
      kind: 'facts',
      state: 'unclaimed',
      claimable: true,
      blockers: []
    });
  });
});
