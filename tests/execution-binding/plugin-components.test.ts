import { expect, it } from 'vitest';
import { newEntityId } from '@keeco/ids';
import { bindingOf, echoCapability, makeAuthority, submit } from './fixtures.js';

it('pins a host contribution and refuses old or missing resources before executing work', async () => {
  let live = true;
  let pin = {
    installationId: newEntityId(),
    packageId: newEntityId(),
    packageKey: '@keeco/bundle-probe',
    packageDigest: `sha256:${'1'.repeat(64)}`,
    controlVersion: 2,
    componentId: 'host',
    resourceId: newEntityId()
  };
  let entered = 0;
  const fixture = makeAuthority({
    deps: () => ({
      components: {
        async resolve(_principal, tool) {
          return tool.capability === 'test.echo' ? (live ? pin : null) : undefined;
        },
        async revalidate(_principal, tool) {
          if (!live || JSON.stringify(tool.component) !== JSON.stringify(pin))
            throw new Error('stale component');
        },
        async withCommitGuard(principal, tools, task) {
          for (const tool of tools) await this.revalidate(principal, tool);
          return task();
        }
      }
    })
  });
  fixture.target.register(echoCapability);
  const request = {
    submission: { idempotencyKey: 'component-binding', prompt: 'read', tools: ['test.echo'] }
  };
  const binding = bindingOf(await submit(fixture, request));
  expect(binding.tools[0]!.component).toEqual(pin);
  await fixture.authority.withBindingCommitGuard(binding, async () => {
    entered++;
  });
  expect(entered).toBe(1);
  live = false;
  expect(bindingOf(await submit(fixture, request)).tools).toEqual([]);
  await expect(
    fixture.authority.withBindingCommitGuard(binding, async () => {
      entered++;
    })
  ).rejects.toThrow('stale component');
  live = true;
  pin = { ...pin, resourceId: newEntityId(), controlVersion: 4 };
  await expect(
    fixture.authority.withBindingCommitGuard(binding, async () => {
      entered++;
    })
  ).rejects.toThrow('stale component');
  const next = bindingOf(await submit(fixture, request));
  expect(next.tools[0]!.component).toEqual(pin);
  await fixture.authority.withBindingCommitGuard(next, async () => {
    entered++;
  });
  expect(entered).toBe(2);
  const withoutOwner = makeAuthority();
  await expect(
    withoutOwner.authority.withBindingCommitGuard(next, async () => {
      entered++;
    })
  ).rejects.toThrow('plugin_component_owner_unavailable');
  expect(entered).toBe(2);
});
