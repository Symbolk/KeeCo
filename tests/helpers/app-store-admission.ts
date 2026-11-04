import type {
  AppStorePublicationBinding,
  AppStorePublicationEvidence
} from '../../packages/app-store/dist/index.js';
/** Deterministic policy evidence only: not scanner, builder or runtime integration. */
export function policyEvidence(binding: AppStorePublicationBinding): AppStorePublicationEvidence {
  const now = Date.now();
  return {
    reference: 'policy-test:receipt',
    subject: binding.owner,
    sourceIdentity: 'policy-test:publisher',
    source: 'developer-tool',
    binding,
    policyVersion: 'policy-test-v1',
    issuedAt: new Date(now - 1000).toISOString(),
    expiresAt: new Date(now + 60000).toISOString(),
    revoked: false,
    containsThirdPartyExecutable: false,
    scan: null
  };
}
