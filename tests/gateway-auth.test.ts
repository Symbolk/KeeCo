import { describe, expect, it } from 'vitest';
import {
  GatewayAccess,
  GatewayAuthError,
  GatewayKeyService,
  InMemoryGatewayApiKeyStore
} from '@keeco/model-gateway';
import { QuotaGuard, createInMemoryRateWindows } from '@keeco/quota';

/**
 * P09 batch 3: gateway Bearer authentication contract (package level). The
 * HTTP endpoint this guards is the inference surface (P04 integration);
 * here the auth/quota semantics are pinned: 401 without a distinguishable
 * reason, closed-scope enforcement, per-key quota with retryAfterMs.
 */

async function fixture(scopes: Record<string, unknown> = {}): Promise<{
  access: GatewayAccess;
  token: string;
}> {
  const keys = new GatewayKeyService(new InMemoryGatewayApiKeyStore());
  const { token } = await keys.create({ tenantId: 't1', name: 'machine', scopes });
  return { access: new GatewayAccess(keys), token };
}

describe('gateway bearer authentication', () => {
  it('accepts a valid key and returns a machine principal', async () => {
    const { access, token } = await fixture({ endpoints: ['chat'] });
    const principal = await access.authenticate(`Bearer ${token}`);
    expect(principal).toMatchObject({ kind: 'gateway_key', tenantId: 't1' });
    expect(principal.keyId).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-7/);
  });

  it('rejects missing, malformed, wrong and revoked tokens as indistinguishable 401s', async () => {
    const { access, token } = await fixture();
    const codes = async (header?: string): Promise<unknown> =>
      access.authenticate(header).catch((e: unknown) => e);
    for (const header of [undefined, 'Basic abc', 'Bearer', 'Bearer lkdg_wrongwrongwrong']) {
      const error = await codes(header);
      expect(error).toBeInstanceOf(GatewayAuthError);
      expect((error as GatewayAuthError).httpStatus).toBe(401);
    }
    const keys = new GatewayKeyService(new InMemoryGatewayApiKeyStore());
    const created = await keys.create({ tenantId: 't1', name: 'x' });
    await keys.revoke('t1', created.key.id);
    const revoked = await new GatewayAccess(keys)
      .authenticate(`Bearer ${created.token}`)
      .catch((e: unknown) => e);
    expect((revoked as GatewayAuthError).httpStatus).toBe(401);
    expect(token).not.toBe(created.token);
  });

  it('enforces scope arrays per dimension; absent = unrestricted, malformed = closed', async () => {
    const open = await fixture({});
    const principal = await open.access.authenticate(`Bearer ${open.token}`);
    expect(() =>
      open.access.assertScope(principal, { endpoint: 'chat', model: 'm1' })
    ).not.toThrow();

    const scoped = await fixture({ endpoints: ['chat'], models: ['*'] });
    const sp = await scoped.access.authenticate(`Bearer ${scoped.token}`);
    expect(() => scoped.access.assertScope(sp, { endpoint: 'chat', model: 'any' })).not.toThrow();
    expect(() => scoped.access.assertScope(sp, { endpoint: 'embeddings' })).toThrow(
      expect.objectContaining({ httpStatus: 403 }) as unknown as Error
    );

    const malformed = await fixture({ endpoints: 'chat' });
    const mp = await malformed.access.authenticate(`Bearer ${malformed.token}`);
    expect(() => malformed.access.assertScope(mp, { endpoint: 'chat' })).toThrow(
      expect.objectContaining({ httpStatus: 403 }) as unknown as Error
    );
  });

  it('consumes per-key quota and maps exhaustion to 429 with retryAfterMs', async () => {
    const keys = new GatewayKeyService(new InMemoryGatewayApiKeyStore());
    const { token } = await keys.create({ tenantId: 't1', name: 'limited' });
    const access = new GatewayAccess(keys, new QuotaGuard(createInMemoryRateWindows()));
    const req = { subject: 'rpm', limit: 1, windowMs: 60_000 };
    await access.checkAccess(`Bearer ${token}`, {}, req);
    const denied = await access.checkAccess(`Bearer ${token}`, {}, req).catch((e: unknown) => e);
    expect(denied).toBeInstanceOf(GatewayAuthError);
    expect((denied as GatewayAuthError).httpStatus).toBe(429);
    expect((denied as GatewayAuthError).retryAfterMs).toBeGreaterThan(0);
  });

  it('composes authenticate → scope → quota in checkAccess', async () => {
    const keys = new GatewayKeyService(new InMemoryGatewayApiKeyStore());
    const { token } = await keys.create({
      tenantId: 't1',
      name: 'composed',
      scopes: { endpoints: ['chat'] }
    });
    const access = new GatewayAccess(keys, new QuotaGuard(createInMemoryRateWindows()));
    const ok = await access.checkAccess(
      `Bearer ${token}`,
      { endpoint: 'chat' },
      { subject: 'rpm', limit: 5, windowMs: 60_000 }
    );
    expect(ok.kind).toBe('gateway_key');
    const scopeDenied = await access
      .checkAccess(`Bearer ${token}`, { endpoint: 'admin' })
      .catch((e: unknown) => e);
    expect((scopeDenied as GatewayAuthError).httpStatus).toBe(403);
  });
});
