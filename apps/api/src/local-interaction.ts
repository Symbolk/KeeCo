import { registerLocalWebsocket } from './local-websocket.js';
import type { FastifyInstance } from 'fastify';
import type { LocalOwnerSession } from '@keeco/identity';
import { BrowserHumanPort, BrowserFrameSource } from '@keeco/plugins/builtin/browser';
import { LeaseManager, ResourceManager, activationBinding } from '@keeco/interaction-runtime';
import { ClientPortService, ViewGateway, FrameHub, ControlChannel } from '@keeco/interaction-view';
import type { mountLocalBuiltinTools } from './local-builtin-tools.js';
import { registerInteractionRoutes } from './interaction-routes.js';
import {
  registerInteractionViewRoute,
  INTERACTION_VIEW_PATH,
  INTERACTION_VIEW_PROTOCOL
} from './interaction-ws.js';
import { createHumanInteractionLauncher } from './interaction-human-launch.js';
import { readSessionToken } from './session-auth.js';

/** Personal-local composition of the same browser driver, view lanes and control leases. */
export function mountLocalInteraction(
  app: FastifyInstance,
  local: Awaited<ReturnType<typeof mountLocalBuiltinTools>>,
  workspaceId: string,
  resolve: (token: string) => Promise<LocalOwnerSession | null>,
  cookieName: string
) {
  const { interactionStore: store, browser, attachments } = local,
    provider = browser.provider;
  const gateway = new ViewGateway(),
    hub = new FrameHub(),
    leases = new LeaseManager({ store });
  const guard = (input: { subjectId: string; resourceId: string }) =>
    browser.service.resourceUseGuard(input);
  const human = new BrowserHumanPort({ store, provider, useGuard: guard });
  const control = new ControlChannel(store, human, human);
  const frames = new BrowserFrameSource(
    { store, provider, attachments, useGuard: guard, guardRecheckIntervalMs: 1000 },
    (id, frame) => hub.ingest(id, frame)
  );
  const binding = async (id: string) => {
    const r = await store.getResource(id),
      a = await store.currentActivation(id);
    if (!r || !a) throw new Error('browser activation unavailable');
    return activationBinding(r, a);
  };
  frames.start();
  app.addHook('preClose', async () => {
    await frames.stop();
  });
  registerInteractionRoutes(app, {
    protocolVersion: { major: 1, minor: 0 },
    launch: createHumanInteractionLauncher({
      store,
      directory: local.directory,
      workspaceId,
      browser: { provider, nodeId: local.nodeId, maxLive: local.maxLive },
      computer: null
    }),
    portFor: (subjectId) =>
      new ClientPortService({
        store,
        leases,
        gateway,
        control,
        subjectId,
        context: {
          authorizeResourceUse: guard,
          closeResource: async (resourceId) => {
            const closed = await new ResourceManager({ store, provider }).close({
              resourceId,
              reason: 'user_stop'
            });
            return {
              confirmed: closed.status === 'closed',
              leftovers: closed.status === 'closed' ? [] : closed.leftovers.map((x) => x.ref)
            };
          },
          pageInfo: async (id) => {
            const b = await binding(id);
            if (provider.navigationInfo) return provider.navigationInfo(b);
            const tabs = await provider.tabs(b);
            return { url: tabs[0]?.url ?? '', title: tabs[0]?.title ?? '' };
          },
          navigate: async (id, url) => {
            await provider.navigate(await binding(id), url, { timeoutMs: 30000 });
          },
          navigateHistory: async (id, command) => {
            if (!provider.navigateHistory) throw new Error('browser history unavailable');
            await provider.navigateHistory(await binding(id), command);
          },
          viewFacts: (id) => human.viewFacts(id, subjectId),
          observeFresh: (id) => human.observeFresh(id),
          observeLive: (id, modes) => human.observeLive(id, modes),
          frameAvailable: (id, attachmentId) => hub.ring(id)?.hasDataRef(attachmentId) ?? false,
          openAttachment: (input) => attachments.open(input),
          currentSurfaceRevision: (id) => human.currentTransformRevision(id),
          onFenceMoved: (id, fence, discard) => {
            gateway.fenceMoved(id, fence);
            hub.fenceMoved(id, discard);
          }
        }
      })
  });
  registerLocalWebsocket(app, INTERACTION_VIEW_PATH, INTERACTION_VIEW_PROTOCOL);
  app.register(async (routes) => {
    registerInteractionViewRoute(routes, {
      gateway,
      hub,
      control,
      fenceOf: async (id) => Number((await store.getResource(id))?.fence ?? -1),
      resolveSubjectId: (request) => {
        const id = request.localActor?.ownerId;
        if (!id) throw new Error('local_owner_required');
        return id;
      },
      verifyResourceUse: async (subjectId, resourceId) =>
        !('refused' in (await guard({ subjectId, resourceId })))
    });
    routes.addHook('onRequest', async (request) => {
      if (request.headers.upgrade?.toLowerCase() !== 'websocket') return;
      const token = readSessionToken(request.headers.cookie, cookieName),
        subjectId = request.localActor?.ownerId;
      // Revoke the transport when the login session expires or is withdrawn.
      const timer = setInterval(() => {
        void (async () => {
          if (!token || !subjectId || (await resolve(token))?.owner.ownerId !== subjectId)
            request.raw.socket.destroy();
        })().catch(() => request.raw.socket.destroy());
      }, 1000);
      timer.unref();
      request.raw.socket.once('close', () => clearInterval(timer));
    });
  });
}
