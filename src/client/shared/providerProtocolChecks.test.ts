import { describe, expect, it } from 'vitest';
import type { ModelProtocol, ProviderProtocolCheckEvidence, ProviderView } from './api/types';
import {
  latestProviderProtocolCheckEvidence,
  providerProtocolVerificationState
} from './providerProtocolChecks';

const provider: ProviderView = {
  id: 'Provider0001',
  tenantId: 'Tenant123456',
  providerKey: 'sophnet',
  name: 'SophNet',
  baseUrl: 'https://provider.example/v1',
  rpmLimit: 0,
  tpmLimit: 0,
  spendLimitMicros: null,
  status: 'active',
  hasCredential: true,
  credentialStatus: 'ok',
  updatedAt: '2026-07-17T08:00:00Z'
};

function evidence(
  protocol: ModelProtocol,
  status: ProviderProtocolCheckEvidence['status'],
  createdAt: string,
  providerUpdatedAt = provider.updatedAt ?? ''
): ProviderProtocolCheckEvidence {
  return {
    id: `${protocol}-${createdAt}`,
    providerId: provider.id,
    protocol,
    status,
    endpointPath: '/v1/test',
    endpointExists: status === 'passed',
    statusCode: status === 'passed' ? 405 : 404,
    latencyMs: 12,
    failureKind: status === 'passed' ? '' : 'endpoint_not_found',
    providerUpdatedAt,
    createdAt
  };
}

describe('provider protocol verification evidence', () => {
  it('uses the latest evidence for each protocol', () => {
    const checks = [
      evidence('openai.responses', 'failed', '2026-07-17T08:01:00Z'),
      evidence('openai.responses', 'passed', '2026-07-17T08:02:00Z')
    ];

    expect(latestProviderProtocolCheckEvidence(checks, 'openai.responses')?.status).toBe('passed');
  });

  it('marks evidence from an older provider revision as stale', () => {
    const check = evidence(
      'anthropic.messages',
      'passed',
      '2026-07-17T07:30:00Z',
      '2026-07-17T07:00:00Z'
    );

    expect(providerProtocolVerificationState(provider, check)).toBe('stale');
    expect(providerProtocolVerificationState(provider, undefined)).toBe('unverified');
  });
});
