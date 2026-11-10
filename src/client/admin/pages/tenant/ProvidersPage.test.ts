import { describe, expect, it } from 'vitest';
import {
  isHttpOrHttpsUrl,
  providerModelDraftSearchParams,
  protocolsNeedingAutomaticCheck,
  verifyDeclaredProviderProtocols
} from './ProvidersPage';

describe('isHttpOrHttpsUrl', () => {
  it('accepts http(s) and rejects typo schemes that Ant Design url type would allow', () => {
    expect(isHttpOrHttpsUrl('https://api.sophnet.com')).toBe(true);
    expect(isHttpOrHttpsUrl('http://api.example.com/v1')).toBe(true);
    expect(isHttpOrHttpsUrl('hhhttps://www.sophnet.com/api/open-ai')).toBe(false);
    expect(isHttpOrHttpsUrl('ftp://files.example.com')).toBe(false);
    expect(isHttpOrHttpsUrl('not-a-url')).toBe(false);
  });
});

describe('providerModelDraftSearchParams', () => {
  it('builds an encoded channel-model creation draft from a discovered model', () => {
    const params = providerModelDraftSearchParams('Provider1234', {
      id: 'glm/5.2 preview',
      displayName: 'GLM-5.2 预览版',
      contextLength: 1_000_000
    });

    expect(params.get('provider')).toBe('Provider1234');
    expect(params.get('create')).toBe('provider-model');
    expect(params.get('upstreamModelId')).toBe('glm/5.2 preview');
    expect(params.get('upstreamModelName')).toBe('GLM-5.2 预览版');
    expect(params.get('contextLength')).toBe('1000000');
  });

  it('uses the upstream model ID as the name and omits an unavailable context window', () => {
    const params = providerModelDraftSearchParams('Provider1234', {
      id: 'deepseek-chat'
    });

    expect(params.get('upstreamModelName')).toBe('deepseek-chat');
    expect(params.has('contextLength')).toBe(false);
  });
});

describe('verifyDeclaredProviderProtocols', () => {
  it('checks every declared protocol once and does not infer fallback protocols', async () => {
    const calls: Array<{ providerId: string; protocol: string }> = [];

    const outcomes = await verifyDeclaredProviderProtocols(
      'Provider1234',
      ['openai.responses', 'anthropic.messages', 'openai.responses'],
      async (providerId, protocol) => {
        calls.push({ providerId, protocol });
        if (protocol === 'anthropic.messages') {
          throw new Error('endpoint not found');
        }
        return { protocol };
      }
    );

    expect(calls).toEqual([
      { providerId: 'Provider1234', protocol: 'openai.responses' },
      { providerId: 'Provider1234', protocol: 'anthropic.messages' }
    ]);
    expect(outcomes.map((outcome) => outcome.status)).toEqual(['fulfilled', 'rejected']);
  });
});

describe('protocolsNeedingAutomaticCheck', () => {
  const now = Date.parse('2026-07-17T08:00:00.000Z');
  const provider = {
    status: 'active' as const,
    updatedAt: '2026-07-17T07:50:00.000Z'
  };
  const protocols = [
    'openai.chat',
    'openai.responses',
    'anthropic.messages',
    'openai.embeddings'
  ] as const;

  it('refreshes missing, stale, and expired evidence without rechecking fresh evidence', () => {
    expect(
      protocolsNeedingAutomaticCheck(
        provider,
        [
          {
            id: 'fresh',
            providerId: 'Provider1234',
            protocol: 'openai.chat',
            status: 'passed',
            endpointPath: '/v1/chat/completions',
            endpointExists: true,
            statusCode: 200,
            latencyMs: 12,
            failureKind: '',
            providerUpdatedAt: provider.updatedAt,
            createdAt: '2026-07-17T07:59:45.000Z'
          },
          {
            id: 'expired',
            providerId: 'Provider1234',
            protocol: 'openai.responses',
            status: 'passed',
            endpointPath: '/v1/responses',
            endpointExists: true,
            statusCode: 200,
            latencyMs: 18,
            failureKind: '',
            providerUpdatedAt: provider.updatedAt,
            createdAt: '2026-07-17T07:55:00.000Z'
          },
          {
            id: 'stale',
            providerId: 'Provider1234',
            protocol: 'anthropic.messages',
            status: 'passed',
            endpointPath: '/v1/messages',
            endpointExists: true,
            statusCode: 200,
            latencyMs: 20,
            failureKind: '',
            providerUpdatedAt: '2026-07-17T07:40:00.000Z',
            createdAt: '2026-07-17T07:59:50.000Z'
          }
        ],
        protocols,
        now,
        60_000
      )
    ).toEqual(['openai.responses', 'anthropic.messages', 'openai.embeddings']);
  });

  it('does not issue background checks for a disabled provider', () => {
    expect(
      protocolsNeedingAutomaticCheck(
        { ...provider, status: 'disabled' },
        [],
        protocols,
        now,
        60_000
      )
    ).toEqual([]);
  });
});
