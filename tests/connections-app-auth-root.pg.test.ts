import { expect, it } from 'vitest';
import { cloudCredentialWorld } from './helpers/cloud-credentials.js';

it('owns application authentication in the serving Web Cordis root and withdraws it on shutdown', async () => {
  const world = await cloudCredentialWorld();
  const registry = world.runtime.context.connections.registry;
  try {
    const method = registry.authMethodOf('client-credentials');
    expect(method?.id).toBe('client-credentials');
    expect(
      registry.authMethodsAll().filter((item) => item.id === 'client-credentials')
    ).toHaveLength(1);
    expect(registry.providerOf('feishu')?.authMethods).toContain('client-credentials');
    await world.app.close();
    expect(registry.authMethodOf('client-credentials')).toBeNull();
  } finally {
    await world.close();
  }
}, 30000);
