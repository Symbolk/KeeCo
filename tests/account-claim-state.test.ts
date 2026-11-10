import { describe, expect, it } from 'vitest';
import {
  AccountClaimStateError,
  viewAccountClaimState,
  type AccountClaimStateFacts
} from '@keeco/session';

/**
 * Identity-claim read-only view (interfaces.md §9.7, A01 ruling 2026-10-18).
 * Pure facts in, frozen DTO shape out: the view never infers a claim from a
 * client, and a terminal fact always beats a stale in-flight marker.
 */

const base: AccountClaimStateFacts = {
  localDefaultId: 'local-account-1',
  provenSameHuman: true,
  planned: true,
  claiming: false,
  decision: null,
  blockers: []
};

describe('viewAccountClaimState', () => {
  it('reports an unclaimed, claimable identity only when both faces agree', () => {
    expect(viewAccountClaimState(base)).toEqual({
      state: 'unclaimed',
      localDefaultId: 'local-account-1',
      claimable: true,
      blockers: []
    });
    expect(viewAccountClaimState({ ...base, provenSameHuman: false }).claimable).toBe(false);
    expect(viewAccountClaimState({ ...base, planned: false }).claimable).toBe(false);
  });

  it('passes the blockers through verbatim, deduped and in first-seen order', () => {
    const view = viewAccountClaimState({
      ...base,
      provenSameHuman: false,
      planned: false,
      blockers: ['same_human_unproven', 'proofs_not_composed', 'same_human_unproven', ' ']
    });
    expect(view.state).toBe('unclaimed');
    expect(view.claimable).toBe(false);
    expect(view.blockers).toEqual(['same_human_unproven', 'proofs_not_composed']);
  });

  it('fails closed when a blocker contradicts a "planned" fact set', () => {
    expect(
      viewAccountClaimState({ ...base, blockers: ['remote_attestation_missing'] }).claimable
    ).toBe(false);
  });

  it('marks an unfinished plan as claiming and never re-offers it', () => {
    expect(viewAccountClaimState({ ...base, claiming: true })).toEqual({
      state: 'claiming',
      localDefaultId: 'local-account-1',
      claimable: false,
      blockers: []
    });
  });

  it('lets a bound terminal fact win over a stale in-flight marker', () => {
    expect(viewAccountClaimState({ ...base, claiming: true, decision: 'claimed' }).state).toBe(
      'claimed'
    );
    expect(viewAccountClaimState({ ...base, claiming: true, decision: 'declined' }).state).toBe(
      'declined'
    );
    expect(viewAccountClaimState({ ...base, decision: 'claimed' }).claimable).toBe(false);
  });

  it('refuses to render a view without a local default identity', () => {
    expect(() => viewAccountClaimState({ ...base, localDefaultId: '  ' })).toThrow(
      AccountClaimStateError
    );
    try {
      viewAccountClaimState({ ...base, localDefaultId: '' });
    } catch (error) {
      expect(error).toMatchObject({ code: 'account_claim_state_unavailable' });
    }
  });
});
