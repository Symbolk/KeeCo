import assert from 'node:assert/strict';

/** Check the installed provider and its declared operations in the isolated host. */
export async function requireInstalledCapabilities(
  call: <T>(method: 'GET', path: string) => Promise<T>,
  domain: string,
  ids: readonly string[]
) {
  const installed = await call<
    {
      installation: { id: string; desiredState: string; observedState: string };
      revision: { packageKey: string };
    }[]
  >('GET', '/api/v1/standard-plugins/installations');
  const active = installed.find(
    ({ installation, revision }) =>
      revision.packageKey === `@keeco/plugins/${domain}` &&
      installation.desiredState === 'enabled' &&
      ['active', 'partially_active'].includes(installation.observedState)
  );
  assert.ok(active, `Required plugin is inactive: ${domain}`);
  const { capabilities } = await call<{ capabilities: { id: string }[] }>(
    'GET',
    `/api/v1/plugins/installations/${active.installation.id}/permissions`
  );
  for (const id of ids)
    assert.ok(
      capabilities.some((item) => item.id === id),
      `Missing operation: ${id}`
    );
}
