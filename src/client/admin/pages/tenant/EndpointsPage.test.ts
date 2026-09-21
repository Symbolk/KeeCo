import { describe, expect, it } from 'vitest';
import type { ModelProtocol, ProviderProtocolCheckEvidence, ProviderView } from '@tlaic/shared/api';
import { buildProviderMutation, latestProtocolCheck, protocolCheckState } from './EndpointsPage';

const provider: ProviderView = {
  id: 'Provider0001',
  tenantId: 'Tenant123456',
  providerKey: 'zai-official',
  name: '智谱官方',
  baseUrl: 'https://provider.example/v1',
  rpmLimit: 60,
  tpmLimit: 60000,
  status: 'active',
  hasCredential: true,
  credentialStatus: 'ok',
  updatedAt: '2026-07-16T08:00:00Z'
};

const check = (
  protocol: ModelProtocol,
  createdAt: string,
  status: ProviderProtocolCheckEvidence['status'] = 'passed'
): ProviderProtocolCheckEvidence => ({
  id: `${protocol}-${createdAt}`,
  providerId: provider.id,
  protocol,
  status,
  endpointPath: '/v1/responses',
  endpointExists: status === 'passed',
  statusCode: status === 'passed' ? 405 : 404,
  latencyMs: 12,
  failureKind: status === 'passed' ? '' : 'endpoint_not_found',
  providerUpdatedAt: '2026-07-16T08:00:00Z',
  createdAt
});

describe('supplier page boundaries', () => {
  it('builds only channel fields and never includes model identity', () => {
    const payload = buildProviderMutation({
      providerKey: ' zai-official ',
      name: ' 智谱官方 ',
      baseUrl: ' https://provider.example/v1 ',
      apiKey: ' secret ',
      rpmLimit: 60,
      tpmLimit: 60000
    });
    expect(payload).toMatchObject({
      providerKey: 'zai-official',
      name: '智谱官方',
      baseUrl: 'https://provider.example/v1',
      rpmLimit: 60,
      tpmLimit: 60000
    });
    expect(payload).not.toHaveProperty('modelId');
    expect(payload).not.toHaveProperty('upstreamModelId');
    expect(payload).not.toHaveProperty('aliases');
    expect(payload).not.toHaveProperty('kind');
  });

  it('selects the latest check per protocol and marks old provider evidence stale', () => {
    const evidence = [
      check('openai.responses', '2026-07-16T08:10:00Z', 'failed'),
      check('openai.responses', '2026-07-16T08:20:00Z', 'passed')
    ];
    expect(latestProtocolCheck(evidence, 'openai.responses')?.status).toBe('passed');
    expect(protocolCheckState(provider, evidence[1])).toBe('passed');
    expect(
      protocolCheckState({ ...provider, updatedAt: '2026-07-16T09:00:00Z' }, evidence[1])
    ).toBe('stale');
  });
});
