import { describe, it, expect, vi } from 'vitest';
import { newEntityId } from '@keeco/ids';
import { InMemoryInteractionStore } from '@keeco/interaction-runtime';
import { createHumanInteractionLauncher } from '../../apps/api/src/interaction-human-launch.js';
import { DeterministicProvider } from './helpers/deterministic.js';

function setup() {
  const accountId = newEntityId(),
    store = new InMemoryInteractionStore();
  const provider = new DeterministicProvider();
  const directory = {
    accountOfAuthentication: vi.fn(async () => accountId),
    ownerContextOfAccount: vi.fn(async () => ({ tenantId: newEntityId(), userId: newEntityId() }))
  };
  const principal = { accountId, accountAuthentication: { kind: 'test-session' } };
  const input = {
    store,
    directory,
    workspaceId: newEntityId(),
    browser: null,
    computer: { provider, nodeId: newEntityId(), maxLive: 1 }
  };
  const launch = createHumanInteractionLauncher(input as never);
  return { accountId, store, provider, directory, principal, launch, input };
}
describe('explicit human resource launch', () => {
  it('uses verified account ownership and grants a human lease without agent authority', async () => {
    const f = setup();
    const row = await f.launch(f.principal as never, {
      kind: 'computer',
      appRef: 'com.apple.calculator'
    });
    expect((await f.store.getResource(row.resourceId))?.ownerAccountId).toBe(f.accountId);
    expect((await f.store.listActiveLeases())[0]).toMatchObject({
      mode: 'human',
      holder: { kind: 'controller', accountId: f.accountId }
    });
  });
  it('refuses forged account identity before provisioning', async () => {
    const f = setup();
    await expect(
      f.launch({ ...f.principal, accountId: newEntityId() } as never, {
        kind: 'computer',
        appRef: 'com.apple.calculator'
      })
    ).rejects.toMatchObject({ code: 'resource_use_forbidden' });
    expect(await f.store.countResourcesByNode(f.input.computer.nodeId, ['ready', 'active'])).toBe(
      0
    );
  });
  it('closes the allocated application if session proof is revoked during opening', async () => {
    const f = setup();
    f.directory.accountOfAuthentication
      .mockResolvedValueOnce(f.accountId)
      .mockResolvedValue(null as never);
    await expect(
      f.launch(f.principal as never, { kind: 'computer', appRef: 'com.apple.calculator' })
    ).rejects.toMatchObject({ code: 'resource_use_forbidden' });
    expect(await f.store.countResourcesByNode(f.input.computer.nodeId, ['ready', 'active'])).toBe(
      0
    );
  });
  it('rejects a user link or old session without an account-session proof', async () => {
    const f = setup();
    await expect(
      f.launch(
        {
          accountId: f.accountId,
          session: { id: newEntityId() },
          authenticatedUserId: newEntityId()
        } as never,
        { kind: 'computer', appRef: 'com.apple.calculator' }
      )
    ).rejects.toMatchObject({ code: 'resource_use_forbidden' });
    expect(await f.store.countResourcesByNode(f.input.computer.nodeId, ['ready', 'active'])).toBe(
      0
    );
  });
  it('honors host capacity and unavailable provider', async () => {
    const f = setup();
    await f.launch(f.principal as never, { kind: 'computer', appRef: 'com.apple.calculator' });
    await expect(
      f.launch(f.principal as never, { kind: 'computer', appRef: 'com.apple.calculator' })
    ).rejects.toMatchObject({ code: 'view_not_negotiable' });
    await expect(
      f.launch(f.principal as never, { kind: 'browser', url: 'https://example.com' })
    ).rejects.toMatchObject({ code: 'not_implemented' });
  });
});
