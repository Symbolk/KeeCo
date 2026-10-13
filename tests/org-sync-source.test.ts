import { randomBytes } from 'node:crypto';
import type { Pool } from 'pg';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { SecretsBox } from '@keeco/secrets';
import { OrgSyncService, type OrgSnapshot } from '@keeco/identity';
import { orgSnapshotLoader } from '../apps/api/src/org-sync-source.js';

afterEach(() => vi.unstubAllGlobals());
describe('Feishu directory adapter', () => {
  it.each(['department-name', 'user-name', 'email', 'parent', 'memberships'])(
    'rejects missing %s before saving a replacement preview',
    async (missing) => {
      const snapshot: OrgSnapshot = {
        externalOrgId: 'corp',
        departments: [{ id: 'dept', name: 'Team', parentId: null }],
        users: [
          { id: 'member', email: 'member@example.test', name: 'Member', departmentIds: ['dept'] }
        ]
      };
      if (missing === 'department-name') Reflect.deleteProperty(snapshot.departments[0]!, 'name');
      if (missing === 'user-name') Reflect.deleteProperty(snapshot.users[0]!, 'name');
      if (missing === 'email') snapshot.users[0]!.email = '';
      if (missing === 'parent') snapshot.departments[0]!.parentId = 'outside-snapshot';
      if (missing === 'memberships') Reflect.deleteProperty(snapshot.users[0]!, 'departmentIds');
      const query = vi.fn().mockResolvedValue({ rows: [{ kind: 'organization' }] });
      const sync = new OrgSyncService({ query } as unknown as Pool, async () => snapshot);
      await expect(
        sync.preview({
          tenantId: 'tenant',
          actorId: 'actor',
          provider: 'feishu',
          strategy: 'replace',
          targetTeamId: '',
          idempotencyKey: 'preview'
        })
      ).rejects.toMatchObject({ code: 'invalid_snapshot' });
      expect(query).toHaveBeenCalledTimes(1);
    }
  );
  it('uses the bound enterprise with the platform app and accepts an empty root user page', async () => {
    const box = new SecretsBox({ masterKey: randomBytes(32).toString('base64') });
    const query = vi
      .fn()
      .mockResolvedValueOnce({
        rows: [{ corp_id: 'corp', client_id: '', client_secret_sealed: '' }]
      })
      .mockResolvedValueOnce({
        rows: [
          {
            client_id: 'app',
            client_secret_sealed: box.encrypt(
              'secret',
              new TextEncoder().encode('platform-oauth-secret')
            )
          }
        ]
      });
    const responses = [
      { code: 0, tenant_access_token: 'test-token' },
      {
        code: 0,
        data: {
          has_more: false,
          items: [{ open_department_id: 'dept', name: 'Engineering', parent_department_id: '0' }]
        }
      },
      { code: 0, data: { has_more: false } },
      {
        code: 0,
        data: {
          has_more: false,
          items: [{ open_id: 'external', name: 'Member', enterprise_email: 'member@example.test' }]
        }
      }
    ];
    const fetch = vi.fn(async () => Response.json(responses.shift()));
    vi.stubGlobal('fetch', fetch);
    const snapshot = await orgSnapshotLoader({ query } as unknown as Pool, box)(
      'tenant',
      'feishu',
      'LOGIN.EXAMPLE.TEST:443'
    );
    expect(query).toHaveBeenCalledTimes(2);
    expect(query.mock.calls[1]?.[1]).toEqual(['login.example.test']);
    expect(query.mock.calls[1]?.[0]).toContain('h.hostname=$1');
    expect(fetch).toHaveBeenCalledTimes(4);
    expect(snapshot.users).toEqual([
      { id: 'external', email: 'member@example.test', name: 'Member', departmentIds: ['dept'] }
    ]);
    expect(snapshot.departments).toHaveLength(2);
  });
  it('does not inherit credentials without an enabled enterprise binding', async () => {
    const box = new SecretsBox({ masterKey: randomBytes(32).toString('base64') });
    const query = vi.fn().mockResolvedValue({ rows: [] });
    const fetch = vi.fn();
    vi.stubGlobal('fetch', fetch);
    await expect(
      orgSnapshotLoader({ query } as unknown as Pool, box)('tenant', 'feishu')
    ).rejects.toMatchObject({ code: 'org_provider_unavailable' });
    expect(query).toHaveBeenCalledTimes(1);
    expect(fetch).not.toHaveBeenCalled();
  });
  it('rejects malformed pages instead of treating them as an empty replacement', async () => {
    const box = new SecretsBox({ masterKey: randomBytes(32).toString('base64') });
    const query = vi.fn().mockResolvedValue({
      rows: [
        {
          corp_id: 'corp',
          client_id: 'app',
          client_secret_sealed: box.encrypt(
            'secret',
            new TextEncoder().encode('enterprise-auth-secret')
          )
        }
      ]
    });
    const responses = [
      { code: 0, tenant_access_token: 'token' },
      { code: 0, data: {} }
    ];
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => Response.json(responses.shift()))
    );
    await expect(
      orgSnapshotLoader({ query } as unknown as Pool, box)('tenant', 'feishu')
    ).rejects.toMatchObject({ code: 'invalid_snapshot' });
  });
});
