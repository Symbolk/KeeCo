import type { RepositoryProvider } from '@keeco/contracts';
import { ConnectorInvokeError } from './connectors.js';
import { EgressError } from './egress.js';
import { ConnectionInvokeError } from './resolve-invoke.js';
import type { ConnectorDefinition } from './registry.js';
import { invokeRepositoryReview, repositoryReviewOperations } from './repository-reviews.js';
import {
  invokeRepositoryRead,
  repositoryHostingEndpoints,
  repositoryReadOperations,
  repositoryStatusError
} from './repository-protocol.js';

/** Repository HTTP protocols receive only the gateway's bounded fetch capability. */
export function createRepositoryReadConnector(provider: RepositoryProvider): ConnectorDefinition {
  const endpoint = repositoryHostingEndpoints[provider];
  return {
    id: `${provider}-repository`,
    provider,
    version: '2.0.0',
    operations: [...repositoryReadOperations, ...repositoryReviewOperations].map((operation) => ({
      id: operation.id,
      title: operation.title,
      version: '2.0.0',
      effect: 'none',
      requiredScopes: [provider === 'github' ? 'repo' : 'projects'],
      dataClasses: ['personal-read'],
      resourceType: `${provider}.repository`,
      inputSchema: operation.inputSchema as Record<string, unknown>,
      timeoutMs: 30_000
    })),
    async invoke(operation, input, exec) {
      exec.signal.throwIfAborted();
      if (!input || typeof input !== 'object' || Array.isArray(input))
        throw new ConnectorInvokeError('repository_invalid_input', '仓库请求参数不合法。');
      const invoke = repositoryReviewOperations.some((entry) => entry.id === operation)
        ? invokeRepositoryReview
        : invokeRepositoryRead;
      return invoke(provider, operation, input as Record<string, unknown>, async (path) => {
        exec.signal.throwIfAborted();
        let response: Response;
        try {
          response = await exec.fetch(`${endpoint.origin}${endpoint.prefix}${path}`, {
            method: 'GET',
            signal: exec.signal,
            headers: {
              'user-agent': 'KeeCo',
              accept: provider === 'github' ? 'application/vnd.github+json' : 'application/json',
              ...(provider === 'github' ? { 'x-github-api-version': '2022-11-28' } : {})
            }
          });
        } catch (error) {
          exec.signal.throwIfAborted();
          if (error instanceof EgressError || error instanceof ConnectionInvokeError) throw error;
          throw new ConnectorInvokeError(
            'repository_unavailable',
            '无法连接仓库服务，请检查网络后重试。'
          );
        }
        exec.signal.throwIfAborted();
        const headers = Object.fromEntries(response.headers);
        if (response.status !== 200) throw repositoryStatusError(response.status, headers);
        let json: unknown;
        try {
          json = await response.json();
        } catch {
          exec.signal.throwIfAborted();
          throw new ConnectorInvokeError(
            'repository_invalid_response',
            '仓库服务返回了无法识别的数据。'
          );
        }
        exec.signal.throwIfAborted();
        return { json, headers };
      });
    }
  };
}
