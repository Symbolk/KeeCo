import { expect, it, vi } from 'vitest';
import type { Pool } from 'pg';
import { newEntityId } from '@keeco/ids';
import { webPluginComponents } from '../packages/execution-plane/src/web-plugin-components.js';
import {
  PRINCIPAL,
  bindingOf,
  echoCapability,
  makeAuthority,
  submit
} from './execution-binding/fixtures.js';

it('omits optional account tools without an account proof but refuses replay of their sealed binding', async () => {
  const fixture = makeAuthority();
  fixture.target.register(echoCapability);
  const tool = bindingOf(
    await submit(fixture, {
      submission: { idempotencyKey: 'web-component-proof', prompt: 'read', tools: ['test.echo'] }
    })
  ).tools[0]!;
  const query = vi.fn();
  const service = {};
  const packageDigest = `sha256:${'1'.repeat(64)}`;
  const components = webPluginComponents({
    pool: { query } as unknown as Pool,
    bundles: [
      {
        packageKey: '@keeco/bundle-probe',
        digest: packageDigest,
        capabilities: ['test.echo'],
        current: () => service
      }
    ]
  });
  const principal = { ...PRINCIPAL, source: 'peer-device' as const };
  expect(await components.resolve(principal, tool)).toBeNull();
  const pinned = {
    ...tool,
    component: {
      installationId: newEntityId(),
      packageId: newEntityId(),
      packageKey: '@keeco/bundle-probe',
      packageDigest,
      controlVersion: 1,
      componentId: 'host',
      resourceId: newEntityId()
    }
  };
  await expect(components.resolve(principal, pinned)).rejects.toThrow('plugin_account_required');
  await expect(components.revalidate(principal, pinned)).rejects.toThrow('plugin_account_required');
  expect(query).not.toHaveBeenCalled();
});
