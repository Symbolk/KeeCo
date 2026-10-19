import { afterEach, describe, expect, it, vi } from 'vitest';
import { newEntityId } from '@keeco/ids';
import type { CuaProvider } from '@keeco/computer-use-cua';
import type { InteractionStore, OwnedAttachmentPort } from '@keeco/interaction-runtime';
import type { FrameHub } from '@keeco/interaction-view';
import { startComputerFrames } from '../../apps/api/src/interaction-computer-frames.js';

afterEach(() => vi.useRealTimers());
function setup() {
  const resourceId = newEntityId(),
    owner = newEntityId(),
    attachmentId = newEntityId(),
    activationId = newEntityId();
  let allowed = true;
  const ingest = vi.fn(),
    remove = vi.fn(async () => {});
  const captureLive = vi.fn(async () => ({
    mode: 'image',
    attachmentRef: attachmentId,
    frameRef: 'frame',
    mimeType: 'image/png',
    byteSize: 100,
    transform: { transformRevision: 1 }
  }));
  const provider = { activeResourceIds: () => [resourceId], captureLive } as unknown as CuaProvider;
  const store = {
    getResource: async () => ({
      id: resourceId,
      ownerAccountId: owner,
      status: 'ready',
      fence: 1,
      nodeId: newEntityId(),
      launchSpec: { providerId: 'cua', providerVersion: '0.34.1' }
    }),
    listResourceLeases: async () => [
      {
        id: newEntityId(),
        status: 'active',
        fence: 1,
        deadlineAt: new Date(Date.now() + 10000).toISOString(),
        holder: { kind: 'run', runId: newEntityId() }
      }
    ],
    currentActivation: async () => ({ id: activationId, generation: 1 })
  } as unknown as InteractionStore;
  const stop = startComputerFrames({
    store,
    provider,
    hub: { ingest } as unknown as FrameHub,
    attachments: { remove } as unknown as OwnedAttachmentPort,
    authorize: async () => allowed,
    onError: () => {
      throw Error('capture error');
    }
  });
  return {
    ingest,
    remove,
    stop,
    attachmentId,
    owner,
    captureLive,
    revoke: () => {
      allowed = false;
    }
  };
}

describe('native live frame lifetime', () => {
  it('keeps deduplicated identical attachments readable after more than the retention window', async () => {
    vi.useFakeTimers();
    const fixture = setup();
    try {
      await vi.advanceTimersByTimeAsync(20000);
      expect(fixture.ingest).toHaveBeenCalledTimes(20);
      expect(fixture.remove).not.toHaveBeenCalled();
      expect(fixture.ingest.mock.calls.at(-1)?.[1].revision).toBe(20);
    } finally {
      await fixture.stop();
    }
    expect(fixture.remove).toHaveBeenCalledTimes(1);
    expect(fixture.remove).toHaveBeenCalledWith({
      attachmentId: fixture.attachmentId,
      ownerAccountId: fixture.owner
    });
  });
  it('withholds pixels when authorization changes during capture', async () => {
    vi.useFakeTimers();
    const fixture = setup();
    const original = fixture.captureLive.getMockImplementation()!;
    fixture.captureLive.mockImplementation(async () => {
      const image = await original();
      fixture.revoke();
      return image;
    });
    try {
      await vi.advanceTimersByTimeAsync(1000);
      expect(fixture.ingest).not.toHaveBeenCalled();
    } finally {
      await fixture.stop();
    }
  });
});
