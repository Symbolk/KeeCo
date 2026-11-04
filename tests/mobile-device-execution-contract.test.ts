import { expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import Ajv from 'ajv/dist/2020.js';
import { newEntityId } from '@keeco/ids';
import {
  deviceExecutionRequestSchema,
  parseDeviceExecutionJson
} from '../apps/mobile/src/trusted-device-execution.js';
import {
  DeviceExecutionProvider,
  type DeviceExecutionProviderOptions
} from '../apps/mobile/host/device-execution-provider.js';
import { effectiveCapabilities } from '../packages/interaction-contracts/src/capabilities.js';
import type {
  TrustedDeviceExecutionFacility,
  DeviceExecutionRequest
} from '../apps/mobile/src/trusted-device-execution.js';

it('keeps the language-independent capability schema compatible with an unavailable adapter', async () => {
  const schema = JSON.parse(
    readFileSync(
      new URL('../packages/interaction-contracts/schemas/capability.json', import.meta.url),
      'utf8'
    )
  );
  const validate = new Ajv().compile(schema);
  expect(validate(await new DeviceExecutionProvider({}).describe())).toBe(true);
});

function transport(options: Partial<DeviceExecutionProviderOptions> = {}) {
  let sink = (_event: string) => {};
  let incarnation = 'host-1';
  let sequence = 0;
  const requests: { handle: number; input: DeviceExecutionRequest }[] = [];
  const caps = {
    protocolVersion: { major: 1, minor: 0 },
    providerId: 'android-device',
    providerVersion: '1.0.0',
    surfaceKinds: ['mobile-screen'],
    observationModes: ['image'],
    actions: ['activate'],
    executionModes: ['foreground'],
    backgroundActions: [],
    viewTransports: ['native-frame'],
    fileTransfer: { upload: false, download: false },
    inputModalities: ['touch'],
    platform: { os: 'android', arch: 'arm64' },
    permissionStates: [],
    available: true
  };
  const facility: TrustedDeviceExecutionFacility = {
    describe: () =>
      JSON.stringify({ abi: 1, incarnation, backend: 'shizuku-shell', capabilities: caps }),
    submit: (raw) => {
      const handle = ++sequence;
      requests.push({ handle, input: JSON.parse(raw) });
      return handle;
    },
    cancel: vi.fn(),
    subscribe: (listener) => {
      sink = listener;
      return () => {
        sink = () => {};
      };
    }
  };
  const binding = {
    resourceId: newEntityId(),
    activationId: newEntityId(),
    generation: 1,
    nodeId: newEntityId(),
    providerId: 'android-device',
    providerVersion: '1.0.0'
  };
  const envelope = {
    invocationId: newEntityId(),
    operationId: newEntityId(),
    subjectId: newEntityId(),
    runId: newEntityId(),
    binding,
    leaseId: newEntityId(),
    fence: 0,
    argsDigest: 'a'.repeat(64),
    policyRevision: 'test',
    deadline: new Date(Date.now() + 5000).toISOString(),
    grantRef: 'ledger:test'
  };
  const action = {
    kind: 'activate' as const,
    target: { observationId: newEntityId(), targetRef: 'target', revision: 1 }
  };
  const authorize = vi.fn(async () => {});
  const provider = new DeviceExecutionProvider({
    facility,
    authorize,
    attachEndpointRef: 'local-display',
    ...options
  });
  const receipt = {
    operationId: envelope.operationId,
    execution: 'completed',
    effect: 'possible',
    verification: 'not_checked',
    attachmentIds: []
  };
  return {
    facility,
    provider,
    caps,
    envelope,
    action,
    authorize,
    requests,
    receipt,
    restart: () => {
      incarnation = 'host-2';
    },
    emit: (value: unknown, epoch = incarnation) =>
      sink(
        JSON.stringify({
          kind: 'result',
          incarnation: epoch,
          handle: requests.at(-1)!.handle,
          value
        })
      )
  };
}

it('releases an old activation only after exact native endpoint death evidence and original cleanup authorization', async () => {
  const f = transport();
  const pending = f.provider.act({ action: f.action }, f.envelope, new AbortController().signal);
  await vi.waitFor(() => expect(f.requests).toHaveLength(1));
  f.emit(f.receipt);
  await pending;
  f.restart();
  Object.assign(f.facility, {
    cleanupWindow: () => JSON.stringify({ state: 'gone', binding: f.envelope.binding })
  });
  expect(await f.provider.close(f.envelope.binding, 'user_stop')).toMatchObject({
    cleanedUp: true,
    leftovers: []
  });
  expect(f.requests).toHaveLength(1); // Cleanup evidence cannot dispatch an action into the replacement.
  expect(f.authorize).toHaveBeenLastCalledWith(
    expect.objectContaining({ operation: 'close', binding: f.envelope.binding }),
    'publish'
  );
});

it('does not free an old activation on missing or mismatched cleanup evidence', async () => {
  for (const evidence of [
    { state: 'unknown', binding: null },
    { state: 'gone', binding: { activationId: newEntityId() } }
  ]) {
    const f = transport();
    const pending = f.provider.act({ action: f.action }, f.envelope, new AbortController().signal);
    await vi.waitFor(() => expect(f.requests).toHaveLength(1));
    f.emit(f.receipt);
    await pending;
    f.restart();
    Object.assign(f.facility, { cleanupWindow: () => JSON.stringify(evidence) });
    await expect(f.provider.close(f.envelope.binding, 'user_stop')).rejects.toThrow();
    expect(f.requests).toHaveLength(1);
  }
});

it('materializes native frame bytes through the owned attachment importer before disclosure', async () => {
  const attachment = newEntityId();
  const importFrame = vi.fn(async () => attachment);
  const f = transport({ importFrame });
  const promise = f.provider.observe(
    f.envelope.binding,
    { modes: ['image'] },
    f.envelope,
    new AbortController().signal
  );
  await vi.waitFor(() => expect(f.requests).toHaveLength(1));
  f.emit({
    kind: 'device-frame',
    binding: f.envelope.binding,
    frameHandle: 1,
    byteSize: 100,
    sha256: 'a'.repeat(64),
    mimeType: 'image/jpeg',
    widthPx: 800,
    heightPx: 1600,
    logicalWidth: 1080,
    logicalHeight: 2160,
    rotation: '0',
    revision: 1,
    frameRef: 'frame-1',
    targetRef: 'display-0',
    capturedAt: new Date().toISOString()
  });
  const observation = await promise;
  expect(importFrame).toHaveBeenCalledOnce();
  expect(observation.observationId).toMatch(/^[a-f0-9-]{36}$/);
  expect(observation.parts[0]).toMatchObject({
    mode: 'image',
    attachmentRef: attachment,
    byteSize: 100
  });
  expect(observation.resourceId).toBe(f.envelope.binding.resourceId);
});

it('keeps absent or unknown optional facilities unavailable without throwing at startup', async () => {
  for (const facility of [
    undefined,
    { describe: () => '{"abi":99}' },
    { describe: () => 'bad json' }
  ]) {
    const provider = new DeviceExecutionProvider({ facility: facility as never });
    const caps = await provider.describe();
    expect(caps.available).toBe(false);
    expect(caps.actions).toEqual([]);
    expect(effectiveCapabilities(caps, {}).actions).toEqual([]);
    expect(await provider.dispose()).toEqual({ disposed: 0, leftovers: 0 });
  }
});
it('rejects raw executable payloads and checks UTF-8 byte budgets before parsing', () => {
  expect(() => parseDeviceExecutionJson('"' + '汉'.repeat(24000) + '"')).toThrow(
    'message_too_large'
  );
  expect(
    deviceExecutionRequestSchema.safeParse({ operation: 'shell', command: 'id' }).success
  ).toBe(false);
  expect(
    deviceExecutionRequestSchema.safeParse({
      operation: 'close',
      incarnation: 'host-1',
      binding: {},
      reason: 'drain',
      shell: 'id'
    }).success
  ).toBe(false);
});
it('does not invent an isolated launch or accept a client-selected device endpoint', async () => {
  const provider = new DeviceExecutionProvider({});
  await expect(
    provider.open(
      {
        resourceId: newEntityId(),
        kind: 'computer',
        providerId: 'android-device',
        providerVersion: '1.0.0',
        nodeId: newEntityId(),
        launchMode: 'isolated'
      },
      new AbortController().signal
    )
  ).rejects.toThrow('attach_required');
});

it('publishes only matching receipts after a fresh authorization check; ignores old incarnation events', async () => {
  const f = transport();
  const pending = f.provider.act({ action: f.action }, f.envelope, new AbortController().signal);
  await vi.waitFor(() => expect(f.requests).toHaveLength(1));
  f.emit(f.receipt, 'old-host');
  expect(f.authorize).toHaveBeenCalledTimes(1);
  f.emit(f.receipt);
  expect(await pending).toEqual(f.receipt);
  expect(f.authorize).toHaveBeenCalledTimes(2);
  await f.provider.dispose();
});

it('refuses changed grants at publication and never replays a request', async () => {
  const f = transport();
  f.authorize.mockResolvedValueOnce(undefined).mockRejectedValueOnce(new Error('revoked'));
  const pending = f.provider.act({ action: f.action }, f.envelope, new AbortController().signal);
  const rejected = expect(pending).rejects.toThrow('revoked');
  await vi.waitFor(() => expect(f.requests).toHaveLength(1));
  f.emit(f.receipt);
  await rejected;
  expect(f.requests).toHaveLength(1);
  await f.provider.dispose();
});

it('reports stop as unconfirmed and retains cleanup debt after cancellation', async () => {
  const f = transport(),
    controller = new AbortController();
  const pending = f.provider.act({ action: f.action }, f.envelope, controller.signal);
  const rejected = expect(pending).rejects.toThrow('stop_unconfirmed');
  await vi.waitFor(() => expect(f.requests).toHaveLength(1));
  controller.abort();
  await rejected;
  expect(f.facility.cancel).toHaveBeenCalledWith(1);
  expect((await f.provider.dispose()).leftovers).toBeGreaterThan(0);
});

it('rejects unsupported actions, expired deadlines, and denied OS permissions before submission', async () => {
  const f = transport();
  await expect(
    f.provider.act(
      { action: { ...f.action, kind: 'key', keys: ['A'] } },
      f.envelope,
      new AbortController().signal
    )
  ).rejects.toThrow('unsupported');
  await expect(
    f.provider.act(
      { action: f.action },
      { ...f.envelope, deadline: '2020-01-01T00:00:00Z' },
      new AbortController().signal
    )
  ).rejects.toThrow('deadline');
  f.caps.permissionStates.push({ permission: 'other', state: 'denied' } as never);
  await expect(
    f.provider.act({ action: f.action }, f.envelope, new AbortController().signal)
  ).rejects.toThrow('permission');
  expect(f.requests).toHaveLength(0);
});

it('does not submit after disposal while authorization is awaiting a response', async () => {
  const f = transport();
  let release!: () => void;
  f.authorize.mockImplementationOnce(
    () =>
      new Promise<void>((resolve) => {
        release = resolve;
      })
  );
  const pending = f.provider.act({ action: f.action }, f.envelope, new AbortController().signal);
  const rejected = expect(pending).rejects.toThrow('closed');
  await f.provider.dispose();
  release();
  await rejected;
  expect(f.requests).toHaveLength(0);
});

it('retains uncertainty if native submit throws after a possible dispatch', async () => {
  const f = transport();
  f.facility.submit = () => {
    throw new Error('binder_lost');
  };
  await expect(
    f.provider.act({ action: f.action }, f.envelope, new AbortController().signal)
  ).rejects.toThrow('binder_lost');
  expect((await f.provider.dispose()).leftovers).toBeGreaterThan(0);
});

it('quarantines a mismatched receipt and refuses further dispatch', async () => {
  const f = transport();
  const pending = f.provider.act({ action: f.action }, f.envelope, new AbortController().signal);
  const rejected = expect(pending).rejects.toThrow('receipt_mismatch');
  await vi.waitFor(() => expect(f.requests).toHaveLength(1));
  f.emit({ ...f.receipt, operationId: newEntityId() });
  await rejected;
  await expect(
    f.provider.act({ action: f.action }, f.envelope, new AbortController().signal)
  ).rejects.toThrow('closed');
  expect(f.requests).toHaveLength(1);
  expect((await f.provider.dispose()).leftovers).toBeGreaterThan(0);
});

it.each(['cancel', 'dispose', 'restart'] as const)(
  'does not publish after %s during the final authority await',
  async (change) => {
    const f = transport(),
      controller = new AbortController();
    let release!: () => void;
    f.authorize.mockResolvedValueOnce(undefined).mockImplementationOnce(
      () =>
        new Promise<void>((resolve) => {
          release = resolve;
        })
    );
    const pending = f.provider.act({ action: f.action }, f.envelope, controller.signal);
    const rejected = expect(pending).rejects.toThrow();
    await vi.waitFor(() => expect(f.requests).toHaveLength(1));
    f.emit(f.receipt);
    await vi.waitFor(() => expect(release).toBeTypeOf('function'));
    if (change === 'cancel') controller.abort();
    else if (change === 'dispose') await f.provider.dispose();
    else f.restart();
    release();
    await rejected;
    expect((await f.provider.dispose()).leftovers).toBeGreaterThan(0);
  }
);

it.each(['unknown', 'interrupted'] as const)(
  'keeps %s as an honest receipt with outstanding cleanup',
  async (execution) => {
    const f = transport();
    const pending = f.provider.act({ action: f.action }, f.envelope, new AbortController().signal);
    await vi.waitFor(() => expect(f.requests).toHaveLength(1));
    f.emit({ ...f.receipt, execution });
    expect((await pending).execution).toBe(execution);
    expect((await f.provider.describe()).available).toBe(false);
    expect((await f.provider.dispose()).leftovers).toBeGreaterThan(0);
  }
);
