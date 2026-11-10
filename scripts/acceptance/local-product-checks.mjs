import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { newEntityId } from '@keeco/ids';

export async function checkLocalProduct({ host, request, check }) {
  const publicHost = { ...host, cookie: '' };
  const brand = await request(publicHost, '/api/public/v1/branding');
  assert.ok(brand);
  await request(
    publicHost,
    '/api/public/v1/telemetry/rum',
    { app: 'app', release: 'isolated', kind: 'web_vital', name: 'LCP', rating: 'good', value: 12 },
    { status: 202 }
  );
  await request(publicHost, '/api/public/v1/telemetry/rum', { app: 'app' }, { status: 400 });
  await request(publicHost, '/api/v1/account/devices', undefined, { status: 401 });
  assert.ok(host.me.unavailableFeatures.includes('communityModelHub'));
  const absent = await request(host, '/api/v1/model-hub', undefined, { status: 501 });
  assert.equal(absent.error.code, 'host_capability_unavailable');
  await request(host, '/api/v1/runtime-modes');
  check(
    'local_public_branding_validated_telemetry_runtime_catalog_and_explicit_capability_absence'
  );
  const accounts = host.runtime.accounts;
  const first = await accounts.localDefault({
    ip: '127.0.0.1',
    userAgent: 'isolated first',
    deviceKey: randomBytes(32).toString('hex')
  });
  const second = await accounts.localDefault({
    ip: '127.0.0.1',
    userAgent: 'isolated second',
    deviceKey: randomBytes(32).toString('hex')
  });
  const client = (token) => ({ ...host, cookie: `${host.config.identity.cookieName}=${token}` });
  const a = client(first.login.token),
    b = client(second.login.token);
  const mine = (await request(a, '/api/v1/account/devices')).data.find((d) => d.current);
  const other = (await request(b, '/api/v1/account/devices')).data.find((d) => d.current);
  assert.ok(mine?.id && other?.id && mine.id !== other.id);
  await request(a, `/api/v1/account/devices/${mine.id}`, { action: 'primary' });
  await request(a, `/api/v1/account/devices/${mine.id}`, { action: 'block' }, { status: 409 });
  await request(
    a,
    `/api/v1/account/devices/${newEntityId()}`,
    { action: 'block' },
    { status: 404 }
  );
  await request(a, `/api/v1/account/devices/${other.id}`, { action: 'block' });
  await request(b, '/api/v1/me', undefined, { status: 401 });
  for (const body of [{ action: ['allow'] }, { action: null }, { action: 'allow', extra: true }])
    await request(a, `/api/v1/account/devices/${other.id}`, body, { status: 400 });
  assert.equal(
    (await request(a, '/api/v1/account/devices')).data.find((d) => d.id === other.id).blocked,
    true
  );
  await request(a, `/api/v1/account/devices/${other.id}`, { action: 'allow' });
  await request(b, '/api/v1/me', undefined, { status: 401 });
  const restored = (await request(a, '/api/v1/account/devices')).data.find(
    (d) => d.id === other.id
  );
  assert.equal(restored.blocked, false);
  check('sqlite_device_primary_protection_block_revokes_and_allow_does_not_resurrect_session');
}
