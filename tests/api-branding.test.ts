import { createHash } from 'node:crypto';
import { afterEach, describe, expect, it } from 'vitest';
import Fastify, { type FastifyInstance } from 'fastify';
import {
  MAX_LOGO_BYTES,
  StaticBrandingHostResolver,
  BrandingService,
  InMemoryBrandingAuditLog,
  InMemoryBrandingStore,
  MemoryBrandingTransactor,
  defaultProfile,
  type BrandingPermissionPort,
  type BrandingServiceDeps,
  type UpdateProfileCommand
} from '@keeco/branding';
import { registerBrandingRoutes } from '../apps/api/src/branding.js';

/**
 * P21a HTTP adapters: the legacy branding surface on a standalone Fastify
 * instance with the in-memory domain fixture — anonymous public reads with
 * ETag/304 and host attribution, the manage surface behind the session seam,
 * RAW asset bytes, and the legacy problem envelope. No database involved.
 */

const FIXED_NOW = new Date('2026-01-01T00:00:00Z');
const PRINCIPAL = 'tenant-1|user-1';

const allowPort: BrandingPermissionPort = { authorize: async () => 'allow' };
const denyPort: BrandingPermissionPort = { authorize: async () => 'deny' };
const brokenPort: BrandingPermissionPort = {
  authorize: async () => {
    throw new Error('permission backend down');
  }
};

/** Real 1×1 PNG (valid CRCs). */
const REAL_PNG = Uint8Array.from(
  Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
    'base64'
  )
);

const PNG_SHA256 = createHash('sha256').update(REAL_PNG).digest('hex');

interface Harness {
  app: FastifyInstance;
  service: BrandingService;
  store: InMemoryBrandingStore;
}

const cleanup: FastifyInstance[] = [];
afterEach(async () => {
  for (const app of cleanup.splice(0).reverse()) await app.close();
});

function makeHarness(
  depsOver: Partial<BrandingServiceDeps> = {},
  routeOver: { uploadRateLimit?: number; uploadRateWindowMs?: number } = {}
): Harness {
  const store = new InMemoryBrandingStore(
    [{ hostId: 'host-a' }, { hostId: 'host-b', overrides: { companyName: 'B Corp' } }],
    () => FIXED_NOW
  );
  const deps: BrandingServiceDeps = {
    store,
    transactor: new MemoryBrandingTransactor(),
    audit: new InMemoryBrandingAuditLog(),
    hostResolver: new StaticBrandingHostResolver('host-a', { 'b.example.com': 'host-b' }),
    permission: allowPort,
    now: () => FIXED_NOW,
    ...depsOver
  };
  const service = new BrandingService(deps);
  const app = Fastify({ logger: false });
  cleanup.push(app);
  registerBrandingRoutes(app, {
    service,
    resolveActor: (request) => {
      const principal = request.headers['x-test-principal'];
      if (typeof principal !== 'string' || principal === '') return null;
      const [tenantId, userId] = principal.split('|');
      return {
        tenantId: tenantId ?? '',
        userId: userId ?? '',
        ipAddress: request.ip,
        userAgent: 'vitest'
      };
    },
    ...routeOver
  });
  return { app, service, store };
}

const profileBody = (over: Partial<UpdateProfileCommand> = {}): UpdateProfileCommand => ({
  companyName: 'Acme',
  companyShortName: 'Acme',
  productName: 'Acme Platform',
  productShortName: 'Acme',
  loginCardSubtitle: 'Welcome',
  loginStoryLines: ['Line one', 'Line two'],
  adminTitle: 'Acme Admin',
  appTitle: 'Acme',
  defaultLocale: 'zh-CN',
  themeColor: '#7c3aed',
  copyrightText: '© 2026 Acme',
  supportEmail: 'support@acme.example.com',
  supportUrl: 'https://acme.example.com/support',
  privacyUrl: 'https://acme.example.com/privacy',
  termsUrl: 'https://acme.example.com/terms',
  icpNumber: '',
  ...over
});

describe('anonymous public branding surface', () => {
  it('serves the resolved profile with the legacy ETag and cache headers', async () => {
    const { app } = makeHarness();
    const response = await app.inject({ url: '/api/public/v1/branding' });
    expect(response.statusCode).toBe(200);
    const body = response.json();
    expect(body.companyName).toBe(defaultProfile(FIXED_NOW).companyName);
    expect(body.revision).toBe(1);
    expect(body.assets).toEqual({});
    expect(response.headers.etag).toBe('"branding-1"');
    expect(response.headers['cache-control']).toBe('no-cache');
    expect(response.headers['x-tlaic-branding-fallback']).toBeUndefined();
  });

  it('answers 304 for a matching If-None-Match', async () => {
    const { app } = makeHarness();
    const fresh = await app.inject({ url: '/api/public/v1/branding' });
    const revalidation = await app.inject({
      url: '/api/public/v1/branding',
      headers: { 'if-none-match': fresh.headers.etag! }
    });
    expect(revalidation.statusCode).toBe(304);
    expect(revalidation.body).toBe('');
  });

  it('marks the built-in default profile with the fallback header', async () => {
    const service = new BrandingService({
      store: null,
      hostResolver: null,
      audit: null,
      transactor: null,
      permission: null,
      now: () => FIXED_NOW
    });
    const app = Fastify({ logger: false });
    cleanup.push(app);
    registerBrandingRoutes(app, { service });
    const response = await app.inject({ url: '/api/public/v1/branding' });
    expect(response.statusCode).toBe(200);
    expect(response.headers['x-tlaic-branding-fallback']).toBe('default');
    expect(response.json().companyName).toBe(defaultProfile(FIXED_NOW).companyName);
  });

  it('attributes hosts from X-Forwarded-Host (first entry) and Host', async () => {
    const { app } = makeHarness();
    expect(
      (
        await app.inject({
          url: '/api/public/v1/branding',
          headers: { 'x-forwarded-host': 'b.example.com, c.example.com' }
        })
      ).json().companyName
    ).toBe('B Corp');
    expect(
      (
        await app.inject({
          url: '/api/public/v1/branding',
          headers: { host: 'b.example.com:8443' }
        })
      ).json().companyName
    ).toBe('B Corp');
  });
});

describe('anonymous public asset surface', () => {
  async function uploadLogo(app: FastifyInstance, hostId = ''): Promise<void> {
    const response = await app.inject({
      method: 'POST',
      url: `/api/center/v1/branding/assets/upsert?slot=logo${hostId ? `&hostId=${hostId}` : ''}`,
      headers: { 'content-type': 'image/png', 'x-test-principal': PRINCIPAL },
      payload: Buffer.from(REAL_PNG)
    });
    expect(response.statusCode).toBe(200);
  }

  it('returns raw bytes with the digest ETag and hardening headers', async () => {
    const { app } = makeHarness();
    await uploadLogo(app);
    const response = await app.inject({ url: '/api/public/v1/branding/assets?slot=logo' });
    expect(response.statusCode).toBe(200);
    expect(response.headers['content-type']).toBe('image/png');
    expect(response.headers['content-length']).toBe(String(REAL_PNG.byteLength));
    expect(response.headers.etag).toBe(`"${PNG_SHA256}"`);
    expect(response.headers['cache-control']).toBe(
      'public, max-age=300, stale-while-revalidate=86400'
    );
    expect(response.headers['x-content-type-options']).toBe('nosniff');
    expect([...response.rawPayload]).toEqual([...REAL_PNG]);
  });

  it('answers 304 for a matching asset ETag', async () => {
    const { app } = makeHarness();
    await uploadLogo(app);
    const revalidation = await app.inject({
      url: '/api/public/v1/branding/assets?slot=logo',
      headers: { 'if-none-match': `"${PNG_SHA256}"` }
    });
    expect(revalidation.statusCode).toBe(304);
  });

  it('scopes assets to the resolved host and slot', async () => {
    const { app } = makeHarness();
    await uploadLogo(app, 'host-b');
    expect(
      (
        await app.inject({
          url: '/api/public/v1/branding/assets?slot=logo',
          headers: { 'x-forwarded-host': 'b.example.com' }
        })
      ).statusCode
    ).toBe(200);
    expect((await app.inject({ url: '/api/public/v1/branding/assets?slot=logo' })).statusCode).toBe(
      404
    );
    expect(
      (
        await app.inject({
          url: '/api/public/v1/branding/assets?slot=favicon',
          headers: { 'x-forwarded-host': 'b.example.com' }
        })
      ).statusCode
    ).toBe(404);
  });

  it('answers the legacy 404s for invalid slots and missing assets', async () => {
    const { app } = makeHarness();
    const invalidSlot = await app.inject({ url: '/api/public/v1/branding/assets?slot=wat' });
    expect(invalidSlot.statusCode).toBe(404);
    expect(invalidSlot.json().code).toBe('branding_asset_slot_invalid');
    const missing = await app.inject({ url: '/api/public/v1/branding/assets?slot=logo' });
    expect(missing.statusCode).toBe(404);
    expect(missing.json().code).toBe('branding_asset_not_found');
  });
});

describe('manage surface (session seam + permission port)', () => {
  it('reads the selected host asset even when the HTTP host resolves elsewhere', async () => {
    const { app } = makeHarness();
    const headers = { 'x-test-principal': PRINCIPAL, host: 'b.example.com' };
    const upload = await app.inject({
      method: 'POST',
      url: '/api/center/v1/branding/assets/upsert?hostId=host-a&slot=logo',
      headers: { ...headers, 'content-type': 'image/png' },
      payload: Buffer.from(REAL_PNG)
    });
    expect(upload.statusCode).toBe(200);
    for (const query of ['hostId=host-a&slot=logo', 'slot=logo']) {
      const preview = await app.inject({ url: '/api/center/v1/branding/assets?' + query, headers });
      expect(preview.statusCode).toBe(200);
      expect(preview.headers).toMatchObject({
        'content-type': 'image/png',
        'content-length': String(REAL_PNG.length),
        'cache-control': 'private, no-store',
        'x-content-type-options': 'nosniff'
      });
      expect(preview.rawPayload).toEqual(Buffer.from(REAL_PNG));
    }
    for (const query of ['hostId=host-b&slot=logo', 'hostId=host-a&slot=favicon']) {
      const missing = await app.inject({ url: '/api/center/v1/branding/assets?' + query, headers });
      expect(missing.statusCode).toBe(404);
      expect(missing.json().code).toBe('branding_asset_not_found');
    }
  });

  it('checks management permission before disclosing even whether an asset exists', async () => {
    const url = '/api/center/v1/branding/assets?hostId=host-a&slot=logo';
    expect((await makeHarness().app.inject({ url })).statusCode).toBe(401);
    for (const [permission, statusCode] of [
      [denyPort, 403],
      [brokenPort, 503]
    ] as const) {
      const denied = await makeHarness({ permission }).app.inject({
        url,
        headers: { 'x-test-principal': PRINCIPAL }
      });
      expect(denied.statusCode).toBe(statusCode);
      expect(denied.headers['content-type']).toContain('application/json');
    }
  });

  it('rejects anonymous callers with the legacy problem envelope', async () => {
    const { app } = makeHarness();
    const response = await app.inject({ url: '/api/center/v1/branding' });
    expect(response.statusCode).toBe(401);
    const body = response.json();
    expect(body).toMatchObject({
      type: 'about:blank',
      status: 401,
      code: 'authentication_required'
    });
    expect(body.detail).toContain('[authentication_required]');
    expect(body.error).toBe(body.detail);
    expect(typeof body.requestId).toBe('string');
  });

  it('maps permission deny to 403 and a broken port to 503', async () => {
    const denied = await makeHarness({ permission: denyPort }).app.inject({
      url: '/api/center/v1/branding',
      headers: { 'x-test-principal': PRINCIPAL }
    });
    expect(denied.statusCode).toBe(403);
    expect(denied.json().code).toBe('branding_forbidden');
    const broken = await makeHarness({ permission: brokenPort }).app.inject({
      url: '/api/center/v1/branding',
      headers: { 'x-test-principal': PRINCIPAL }
    });
    expect(broken.statusCode).toBe(503);
    expect(broken.json().code).toBe('branding_unavailable');
  });

  it('serves the explicit host profile and updates it atomically', async () => {
    const { app } = makeHarness();
    const before = await app.inject({
      url: '/api/center/v1/branding?hostId=host-b',
      headers: { 'x-test-principal': PRINCIPAL }
    });
    expect(before.json().companyName).toBe('B Corp');
    const updated = await app.inject({
      method: 'POST',
      url: '/api/center/v1/branding/update?hostId=host-a',
      headers: { 'x-test-principal': PRINCIPAL },
      payload: profileBody()
    });
    expect(updated.statusCode).toBe(200);
    expect(updated.json()).toMatchObject({ companyName: 'Acme', revision: 2 });
    // The public surface observes the new revision through its ETag.
    expect((await app.inject({ url: '/api/public/v1/branding' })).headers.etag).toBe(
      '"branding-2"'
    );
  });

  it('rejects malformed profile payloads and oversize bodies', async () => {
    const { app } = makeHarness();
    const invalid = await app.inject({
      method: 'POST',
      url: '/api/center/v1/branding/update',
      headers: { 'x-test-principal': PRINCIPAL },
      payload: { companyName: 'No other fields' }
    });
    expect(invalid.statusCode).toBe(400);
    expect(invalid.json().code).toBe('branding_profile_invalid');
    const oversized = await app.inject({
      method: 'POST',
      url: '/api/center/v1/branding/update',
      headers: { 'x-test-principal': PRINCIPAL },
      payload: profileBody({ companyName: 'x'.repeat(300 * 1024) })
    });
    expect(oversized.statusCode).toBe(413);
  });
});

describe('RAW asset upsert and delete', () => {
  it('accepts PNG bytes that are not multipart and echoes the metadata', async () => {
    const { app } = makeHarness();
    const response = await app.inject({
      method: 'POST',
      url: '/api/center/v1/branding/assets/upsert?slot=logo',
      headers: { 'content-type': 'image/png', 'x-test-principal': PRINCIPAL },
      payload: Buffer.from(REAL_PNG)
    });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({
      slot: 'logo',
      contentType: 'image/png',
      byteSize: REAL_PNG.byteLength,
      revision: 1,
      updatedAt: FIXED_NOW.toISOString()
    });
  });

  it('rejects anonymous uploads, invalid slots, oversize and malformed bytes', async () => {
    const { app } = makeHarness();
    const anonymous = await app.inject({
      method: 'POST',
      url: '/api/center/v1/branding/assets/upsert?slot=logo',
      headers: { 'content-type': 'image/png' },
      payload: Buffer.from(REAL_PNG)
    });
    expect(anonymous.statusCode).toBe(401);
    const badSlot = await app.inject({
      method: 'POST',
      url: '/api/center/v1/branding/assets/upsert?slot=wat',
      headers: { 'content-type': 'image/png', 'x-test-principal': PRINCIPAL },
      payload: Buffer.from(REAL_PNG)
    });
    expect(badSlot.statusCode).toBe(400);
    expect(badSlot.json().code).toBe('branding_asset_slot_invalid');
    const oversize = await app.inject({
      method: 'POST',
      url: '/api/center/v1/branding/assets/upsert?slot=logo',
      headers: { 'content-type': 'image/png', 'x-test-principal': PRINCIPAL },
      payload: Buffer.alloc(MAX_LOGO_BYTES + 1)
    });
    expect(oversize.statusCode).toBe(413);
    expect(oversize.json().code).toBe('branding_asset_too_large');
    const malformed = await app.inject({
      method: 'POST',
      url: '/api/center/v1/branding/assets/upsert?slot=logo',
      headers: { 'content-type': 'image/png', 'x-test-principal': PRINCIPAL },
      payload: Buffer.from([1, 2, 3])
    });
    expect(malformed.statusCode).toBe(400);
    expect(malformed.json().code).toBe('branding_asset_invalid');
  });

  it('rate-limits repeated uploads per user and slot (fixed window)', async () => {
    const { app } = makeHarness({}, { uploadRateLimit: 2, uploadRateWindowMs: 60_000 });
    for (let attempt = 1; attempt <= 2; attempt += 1) {
      const response = await app.inject({
        method: 'POST',
        url: '/api/center/v1/branding/assets/upsert?slot=logo',
        headers: { 'content-type': 'image/png', 'x-test-principal': PRINCIPAL },
        payload: Buffer.from(REAL_PNG)
      });
      expect(response.statusCode).toBe(200);
    }
    const blocked = await app.inject({
      method: 'POST',
      url: '/api/center/v1/branding/assets/upsert?slot=logo',
      headers: { 'content-type': 'image/png', 'x-test-principal': PRINCIPAL },
      payload: Buffer.from(REAL_PNG)
    });
    expect(blocked.statusCode).toBe(429);
    expect(blocked.json().code).toBe('branding_upload_rate_limited');
    // Another slot is a different window.
    const otherSlot = await app.inject({
      method: 'POST',
      url: '/api/center/v1/branding/assets/upsert?slot=favicon',
      headers: { 'content-type': 'image/png', 'x-test-principal': PRINCIPAL },
      payload: Buffer.from(REAL_PNG)
    });
    expect(otherSlot.statusCode).toBe(200);
  });

  it('deletes with 204, then 404 when the slot is already empty', async () => {
    const { app } = makeHarness();
    await app.inject({
      method: 'POST',
      url: '/api/center/v1/branding/assets/upsert?slot=logo',
      headers: { 'content-type': 'image/png', 'x-test-principal': PRINCIPAL },
      payload: Buffer.from(REAL_PNG)
    });
    const deleted = await app.inject({
      method: 'POST',
      url: '/api/center/v1/branding/assets/delete?slot=logo',
      headers: { 'x-test-principal': PRINCIPAL }
    });
    expect(deleted.statusCode).toBe(204);
    expect(deleted.body).toBe('');
    const missing = await app.inject({
      method: 'POST',
      url: '/api/center/v1/branding/assets/delete?slot=logo',
      headers: { 'x-test-principal': PRINCIPAL }
    });
    expect(missing.statusCode).toBe(404);
    expect(missing.json().code).toBe('branding_asset_not_found');
    const badSlot = await app.inject({
      method: 'POST',
      url: '/api/center/v1/branding/assets/delete?slot=wat',
      headers: { 'x-test-principal': PRINCIPAL }
    });
    expect(badSlot.statusCode).toBe(400);
  });
});
