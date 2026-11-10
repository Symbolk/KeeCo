import { randomBytes } from 'node:crypto';
import { existsSync } from 'node:fs';
import { afterEach, expect, it } from 'vitest';
import { hashPassword } from '@keeco/identity';
import { isEntityId, newEntityId } from '@keeco/ids';
import type { InvocationContext } from '@keeco/agent-protocol';
import { appStoreOwnerSchema, defaultCompanionSettings } from '@keeco/contracts';
import { accountCookie, accountWorld } from './helpers/account-world.js';

const cleanup: (() => Promise<unknown>)[] = [];
afterEach(async () => {
  for (const close of cleanup.splice(0).reverse()) await close();
});

it.skipIf(!existsSync('.local/test-database.yaml'))(
  'keeps an authenticated historical account on the homepage without false expiry or owner rejection',
  async () => {
    const world = await accountWorld(cleanup, 'legacy_account_home', {
      secrets: { masterKey: randomBytes(32).toString('base64') }
    });
    // Restore the shape persisted by migration 0079 in this private schema only.
    // The production INSERT guard remains enabled and new accounts remain UUID v7.
    const accountId = 'acct:usr_0123456789abcdef01234567';
    const userId = 'usr_0123456789abcdef01234567';
    const password = 'Isolated-legacy-login-123';
    await world.pool.query(
      'ALTER TABLE identity_accounts DISABLE TRIGGER preserve_account_identity'
    );
    try {
      await world.pool.query(
        "INSERT INTO identity_accounts(id,authentication_mode) VALUES($1,'account')",
        [accountId]
      );
    } finally {
      await world.pool.query(
        'ALTER TABLE identity_accounts ENABLE TRIGGER preserve_account_identity'
      );
    }
    await world.pool.query(
      "INSERT INTO identity_tenants(id,name,kind,status) VALUES('legacy-home','Historical enterprise','organization','active')"
    );
    await world.pool.query(
      "INSERT INTO identity_users(id,tenant_id,email,display_name,status,roles,password_hash,created_at,updated_at) VALUES($1,'legacy-home','legacy-home@example.test','Historical member','active','[]','unusable:account',now(),now())",
      [userId]
    );
    await world.pool.query(
      "INSERT INTO identity_account_credentials(account_id,email,display_name,password_hash) VALUES($1,'legacy-home@example.test','Historical member',$2)",
      [accountId, await hashPassword(password)]
    );
    await world.pool.query('UPDATE identity_accounts SET owner_user_id=$1 WHERE id=$2', [
      userId,
      accountId
    ]);
    await world.pool.query(
      "INSERT INTO identity_account_memberships(user_id,account_id,tenant_id) VALUES($1,$2,'legacy-home')",
      [userId, accountId]
    );
    const login = await world.app.inject({
      method: 'POST',
      url: '/api/v1/auth/login',
      payload: { email: 'legacy-home@example.test', password }
    });
    expect(login.statusCode, login.body).toBe(200);
    expect(login.json().accountId).toBe(accountId);
    const cookie = accountCookie(login);
    const paths = [
      '/api/v1/me',
      '/api/v1/personal-companion',
      '/api/v1/personal-companion/settings',
      '/api/v1/personal-todos',
      '/api/v1/running-agents',
      '/api/v1/session-attention',
      '/api/v1/meeting-agenda',
      '/api/v1/notifications?limit=20',
      '/api/v1/projects',
      '/api/v1/sessions',
      '/api/self/v1/models/default',
      '/api/v1/app-store/items',
      '/api/v1/app-store/updates',
      '/api/v1/mcp/input-requests'
    ];
    for (const url of paths) {
      const response = await world.app.inject({ url, headers: { cookie } });
      expect.soft(response.statusCode, `${url}: ${response.body}`).toBe(200);
    }
    const mailbox = world.built.mcpInputDecisions!;
    const abort = new AbortController();
    cleanup.push(async () => {
      abort.abort();
    });
    const scopes = [
      { tenantId: 'legacy-home', workspaceId: 'default', subjectId: userId },
      { tenantId: 'legacy-home', workspaceId: 'default', subjectId: newEntityId() },
      { tenantId: 'legacy-home', workspaceId: 'elsewhere', subjectId: userId },
      { tenantId: 'elsewhere', workspaceId: 'default', subjectId: userId }
    ];
    const pending = scopes.map((scope, index) =>
      mailbox.decide({
        invocation: {
          runId: newEntityId(),
          sessionId: newEntityId(),
          principal: {
            ...scope,
            subjectKind: 'user',
            source: 'http-session'
          }
        } as InvocationContext,
        connectionId: 'isolated-connection',
        intentId: `isolated-${index}`,
        round: 0,
        nonce: `isolated-${index}`,
        request: { params: { message: 'Enter a value' } },
        signal: abort.signal
      })
    );
    cleanup.push(async () => {
      abort.abort();
      await Promise.all(pending);
    });
    const rows = await Promise.all(
      scopes.map(async (scope) => {
        await expect
          .poll(
            async () =>
              (await mailbox.list(scope.tenantId, scope.workspaceId, scope.subjectId)).length
          )
          .toBe(1);
        return (await mailbox.list(scope.tenantId, scope.workspaceId, scope.subjectId))[0]!;
      })
    );
    const inputs = await world.app.inject({
      url: '/api/v1/mcp/input-requests',
      headers: { cookie }
    });
    expect(inputs.statusCode).toBe(200);
    expect(inputs.json().data.map((row: { requestId: string }) => row.requestId)).toEqual([
      rows[0]!.requestId
    ]);
    const decide = (requestId: string) =>
      world.app.inject({
        method: 'POST',
        url: '/api/v1/mcp/input-requests/decide',
        headers: { cookie },
        payload: { requestId, action: 'accept', content: { answer: 'provided' } }
      });
    for (const row of rows.slice(1)) expect((await decide(row.requestId)).statusCode).toBe(404);
    expect((await decide(rows[0]!.requestId)).statusCode).toBe(200);
    await expect(pending[0]).resolves.toEqual({
      nonce: 'isolated-0',
      action: 'accept',
      content: { answer: 'provided' }
    });
    expect((await decide(rows[0]!.requestId)).statusCode).toBe(404);
    expect((await world.app.inject('/api/v1/mcp/input-requests')).statusCode).toBe(401);
    expect(
      (await world.app.inject({ url: '/api/v1/mcp/approvals', headers: { cookie } })).statusCode
    ).toBe(403);
    abort.abort();
    await Promise.all(pending);
    const save = await world.app.inject({
      method: 'POST',
      url: '/api/v1/personal-companion/settings',
      headers: { cookie },
      payload: { expectedRevision: 0, settings: defaultCompanionSettings() }
    });
    expect(save.statusCode, save.body).toBe(200);
    expect(save.json().record.accountId).toBe(accountId);
    const reopened = await world.app.inject({
      url: '/api/v1/personal-companion/settings',
      headers: { cookie }
    });
    expect(reopened.json().record).toEqual(save.json().record);
    const owned = await world.pool.query(
      'SELECT id,owner_id FROM store_items WHERE owner_kind=$1 AND owner_id=$2',
      ['account', accountId]
    );
    expect(owned.rows.length).toBeGreaterThan(0);
    expect(owned.rows.every((row) => isEntityId(row.id) && row.owner_id === accountId)).toBe(true);
    // Historical reference support must not become a new identity allocation policy.
    await expect(
      world.pool.query("INSERT INTO identity_accounts(id) VALUES('acct:usr_new_forbidden')")
    ).rejects.toThrow();
    expect(appStoreOwnerSchema.safeParse({ kind: 'local-owner', id: accountId }).success).toBe(
      false
    );
    expect(appStoreOwnerSchema.safeParse({ kind: 'enterprise', id: accountId }).success).toBe(
      false
    );
    expect(appStoreOwnerSchema.safeParse({ kind: 'account', id: userId }).success).toBe(false);
    expect((await world.app.inject('/api/v1/app-store/updates')).statusCode).toBe(401);
    const session = await world.pool.query(
      'SELECT revoked_at FROM identity_account_sessions WHERE account_id=$1',
      [accountId]
    );
    expect(session.rows).toEqual([{ revoked_at: null }]);
    await world.pool.query(
      'UPDATE identity_account_sessions SET revoked_at=now() WHERE account_id=$1',
      [accountId]
    );
    expect(
      (await world.app.inject({ url: '/api/v1/app-store/updates', headers: { cookie } })).statusCode
    ).toBe(401);
    expect(
      (await world.app.inject({ url: '/api/v1/mcp/input-requests', headers: { cookie } }))
        .statusCode
    ).toBe(401);
  },
  60_000
);
