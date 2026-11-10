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
    kind: 'account' as const,
    subjectOfAuthentication: vi.fn(async (): Promise<string | null> => accountId),
    subjectOfUser: async () => null,
    ownerContextOfSubject: vi.fn(async () => ({ tenantId: newEntityId(), userId: newEntityId() }))
  };
  const principal = {
    accountId,
    accountAuthentication: { kind: 'account-session' as const, accountId, sessionId: newEntityId() }
  };
  const input = {
    store,
    directory,
    workspaceId: newEntityId(),
    browser: null,
    computer: { provider, nodeId: newEntityId(), maxLive: 1 },
    keecoGrant: async () => 'granted' as const
  };
  const launch = createHumanInteractionLauncher(input);
  return { accountId, store, provider, directory, principal, launch, input };
}
describe('explicit human resource launch', () => {
  it('uses host owner authority locally and rejects cloud proofs or mismatched owner scope', async () => {
    const f = setup();
    const principal = {
      kind: 'local-owner' as const,
      ownerId: newEntityId(),
      userId: newEntityId(),
      tenantId: newEntityId()
    };
    let active = true;
    const directory = {
      kind: 'local-owner' as const,
      subjectOfAuthentication: async () => null,
      subjectOfUser: async (id: string) =>
        active && id === principal.userId ? principal.ownerId : null,
      ownerContextOfSubject: async (id: string) =>
        active && id === principal.ownerId
          ? { userId: principal.userId, tenantId: principal.tenantId }
          : null
    };
    const launch = createHumanInteractionLauncher({ ...f.input, directory });
    const request = { kind: 'computer' as const, appRef: 'com.apple.calculator' };
    await expect(launch({ ...principal, tenantId: newEntityId() }, request)).rejects.toMatchObject({
      code: 'resource_use_forbidden'
    });
    await expect(launch(f.principal as never, request)).rejects.toMatchObject({
      code: 'resource_use_forbidden'
    });
    const row = await launch(principal, request);
    expect((await f.store.getResource(row.resourceId))?.ownerSubjectId).toBe(principal.ownerId);
    active = false;
    await expect(launch(principal, request)).rejects.toMatchObject({
      code: 'resource_use_forbidden'
    });
  });
  it('uses verified account ownership and grants a human lease without agent authority', async () => {
    const f = setup();
    const row = await f.launch(f.principal as never, {
      kind: 'computer',
      appRef: 'com.apple.calculator'
    });
    expect((await f.store.getResource(row.resourceId))?.ownerSubjectId).toBe(f.accountId);
    expect((await f.store.listActiveLeases())[0]).toMatchObject({
      mode: 'human',
      holder: { kind: 'controller', subjectId: f.accountId }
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
    f.directory.subjectOfAuthentication.mockResolvedValueOnce(f.accountId).mockResolvedValue(null);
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
  it('does not launch when KeeCo authorization is denied, revoked, or missing', async () => {
    for (const grant of ['denied', 'revoked', 'unset'] as const) {
      const f = setup();
      const launch = createHumanInteractionLauncher({
        ...f.input,
        keecoGrant: async () => grant
      });
      await expect(
        launch(f.principal as never, { kind: 'computer', appRef: 'com.apple.calculator' })
      ).rejects.toMatchObject({ code: 'resource_use_forbidden' });
      expect(f.provider.openCalls).toBe(0);
    }
    const missing = setup();
    const { keecoGrant: _grant, ...withoutGrant } = missing.input;
    const launch = createHumanInteractionLauncher(withoutGrant);
    await expect(
      launch(missing.principal as never, { kind: 'computer', appRef: 'com.apple.calculator' })
    ).rejects.toThrow('尚未获得 KeeCo 授权');
    expect(missing.provider.openCalls).toBe(0);
  });
  it('does not launch when the device is unreachable or OS authorization is denied', async () => {
    const unreachable = setup();
    unreachable.provider.describe = async () => {
      throw new Error('driver transport failure');
    };
    await expect(
      unreachable.launch(unreachable.principal as never, {
        kind: 'computer',
        appRef: 'com.apple.calculator'
      })
    ).rejects.toThrow('执行设备当前不可达');
    expect(unreachable.provider.openCalls).toBe(0);

    const denied = setup();
    const described = await denied.provider.describe();
    denied.provider.describe = async () => ({
      ...described,
      available: false,
      permissionStates: [{ permission: 'screen_capture', state: 'denied' }]
    });
    await expect(
      denied.launch(denied.principal as never, { kind: 'computer', appRef: 'com.apple.calculator' })
    ).rejects.toThrow('系统权限设置');
    expect(denied.provider.openCalls).toBe(0);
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
