import { expect, it } from 'vitest';
import { LocalOwnerManagementAuthority } from '../packages/identity/src/management-authority-local.js';
import type { LocalOwner } from '../packages/identity/src/local-owner-store.js';

const owner: LocalOwner = {
  kind: 'local-owner',
  ownerId: 'owner',
  tenantId: 'personal-tenant',
  userId: 'user',
  deviceId: 'device',
  deviceName: 'This computer'
};

it('labels the host scope as personal and does not repeat it as an organization', async () => {
  const authority = new LocalOwnerManagementAuthority(
    async () => owner,
    async () => [
      { id: 'personal-tenant', name: '', kind: 'personal' },
      { id: 'team-tenant', name: 'Team', kind: 'team' },
      { id: 'org-tenant', name: 'Acme', kind: 'organization' },
      { id: 'unknown-tenant', name: 'Unknown' }
    ]
  );
  const scopes = await authority.scopes({
    ownerId: owner.ownerId,
    userId: owner.userId,
    tenantId: owner.tenantId,
    sessionId: 'session',
    sourceTokenHash: 'hash'
  });
  expect(scopes.map(({ tenantId, name, kind }) => ({ tenantId, name, kind }))).toEqual([
    { tenantId: 'personal-tenant', name: 'This computer', kind: 'personal' },
    { tenantId: 'team-tenant', name: 'Team', kind: 'team' },
    { tenantId: 'org-tenant', name: 'Acme', kind: 'organization' },
    { tenantId: '', name: '平台管理', kind: undefined }
  ]);
});
