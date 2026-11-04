import { expect, it } from 'vitest';
import { connectionScopes } from './connectionRows';
import type { ProviderCatalogEntry } from './connectionAttempt';

it('replaces the authentication base while preserving selected operations and original grants', () => {
  const provider = {
    manifest: { authorizationScopes: ['offline_access'] },
    connectors: [
      {
        operations: [
          { id: 'read', requiredScopes: ['documents:read'] },
          { id: 'write', requiredScopes: ['documents:write'] }
        ]
      }
    ]
  } as unknown as ProviderCatalogEntry;
  expect(connectionScopes(provider, ['read'], ['already:granted'], ['tenant:read'])).toEqual([
    'tenant:read',
    'already:granted',
    'documents:read'
  ]);
  expect(connectionScopes(provider, ['read'], [], [])).toEqual(['documents:read']);
  expect(connectionScopes(provider, ['read'])).toEqual(['offline_access', 'documents:read']);
});
