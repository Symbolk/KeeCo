import { newEntityId } from '@keeco/ids';
import type { CuaProvider } from '@keeco/computer-use-cua';
import type { InteractionStore, OwnedAttachmentPort } from '@keeco/interaction-runtime';
import type { FrameHub } from '@keeco/interaction-view';

/** Bounded capture-only previews. No AX refresh, input, or background agent run. */
export function startComputerFrames(input: {
  store: InteractionStore;
  provider: CuaProvider;
  attachments: OwnedAttachmentPort;
  hub: FrameHub;
  authorize: (accountId: string, resourceId: string) => Promise<boolean>;
  onError: () => void;
}): () => Promise<void> {
  const frames = new Map<
    string,
    { owner: string; ids: string[]; revision: number; runId: string }
  >();
  let stopped = false;
  let pending: Promise<void> | null = null;
  const capture = async () => {
    for (const resourceId of input.provider.activeResourceIds()) {
      if (stopped) break;
      const resource = await input.store.getResource(resourceId);
      if (
        !resource ||
        !['ready', 'active'].includes(resource.status) ||
        !(await input.authorize(resource.ownerAccountId, resourceId))
      )
        continue;
      const lease = (await input.store.listResourceLeases(resourceId)).find(
        (entry) => entry.status === 'active' && Date.parse(entry.deadlineAt) > Date.now()
      );
      const activation = await input.store.currentActivation(resourceId);
      if (!lease || !activation) continue;
      const binding = {
        resourceId,
        activationId: activation.id,
        generation: Number(activation.generation),
        nodeId: resource.nodeId,
        providerId: resource.launchSpec.providerId,
        providerVersion: resource.launchSpec.providerVersion
      };
      const retained = frames.get(resourceId) ?? {
        owner: resource.ownerAccountId,
        ids: [],
        revision: 0,
        runId: newEntityId()
      };
      frames.set(resourceId, retained);
      const image = await input.provider.captureLive(binding, {
        invocationId: newEntityId(),
        operationId: newEntityId(),
        accountId: resource.ownerAccountId,
        runId: retained.runId,
        binding,
        leaseId: lease.id,
        fence: Number(lease.fence),
        argsDigest: '0'.repeat(64),
        policyRevision: 'live-preview',
        grantRef: `lease:${lease.id}`,
        deadline: lease.deadlineAt
      });
      if (!image) continue;
      // The attachment store deduplicates identical pixels. Repeated frames
      // must not evict/delete an attachment still referenced by the live ring.
      const prior = retained.ids.indexOf(image.attachmentRef);
      if (prior >= 0) retained.ids.splice(prior, 1);
      retained.ids.push(image.attachmentRef);
      frames.set(resourceId, retained);
      const current = await input.store.getResource(resourceId);
      const currentActivation = await input.store.currentActivation(resourceId);
      if (
        !stopped &&
        current &&
        ['ready', 'active'].includes(current.status) &&
        Number(current.fence) === Number(lease.fence) &&
        currentActivation?.id === activation.id &&
        Date.parse(lease.deadlineAt) > Date.now() &&
        (await input.authorize(resource.ownerAccountId, resourceId))
      )
        input.hub.ingest(resourceId, {
          revision: ++retained.revision,
          frameRef: image.frameRef,
          mimeType: image.mimeType as 'image/png',
          byteSize: image.byteSize,
          dataRef: image.attachmentRef,
          transform: image.transform,
          capturedAt: new Date().toISOString()
        });
      for (const attachmentId of retained.ids.splice(0, Math.max(0, retained.ids.length - 16)))
        await input.attachments.remove?.({ attachmentId, ownerAccountId: retained.owner });
    }
    for (const [resourceId, retained] of frames) {
      if (input.provider.activeResourceIds().includes(resourceId)) continue;
      for (const attachmentId of retained.ids)
        await input.attachments.remove?.({ attachmentId, ownerAccountId: retained.owner });
      frames.delete(resourceId);
    }
  };
  const timer = setInterval(() => {
    if (pending || stopped) return;
    pending = capture()
      .catch(input.onError)
      .finally(() => {
        pending = null;
      });
  }, 1000);
  timer.unref();
  return async () => {
    stopped = true;
    clearInterval(timer);
    await pending;
    for (const retained of frames.values())
      for (const attachmentId of retained.ids)
        await input.attachments.remove?.({ attachmentId, ownerAccountId: retained.owner });
    frames.clear();
  };
}
