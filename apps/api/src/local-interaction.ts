import { createServer } from 'node:http';
import websocket from '@fastify/websocket';
import type { FastifyInstance } from 'fastify';
import type { AccountPrincipal } from '@keeco/identity';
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
  resolve: (token: string) => Promise<AccountPrincipal | null>,
  cookieName: string
) {
  const { interactionStore: store, browser, attachments } = local,
    provider = browser.provider;
  const gateway = new ViewGateway(),
    hub = new FrameHub(),
    leases = new LeaseManager({ store });
  const guard = (input: { accountId: string; resourceId: string }) =>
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
    portFor: (accountId) =>
      new ClientPortService({
        store,
        leases,
        gateway,
        control,
        accountId,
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
          viewFacts: (id) => human.viewFacts(id, accountId),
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
  const dispatch = createServer();
  // Local origin + cookie validation runs in app-core before the WS handler.
  // A separate dispatcher keeps API upgrades independent of Vite HMR.
  app.register(websocket, {
    options: {
      server: dispatch,
      handleProtocols: (protocols) =>
        protocols.has(INTERACTION_VIEW_PROTOCOL) ? INTERACTION_VIEW_PROTOCOL : false
    },
    preClose(done) {
      for (const client of this.websocketServer.clients) client.terminate();
      this.websocketServer.close(done);
    }
  });
  app.register(async (routes) => {
    registerInteractionViewRoute(routes, {
      gateway,
      hub,
      control,
      fenceOf: async (id) => Number((await store.getResource(id))?.fence ?? -1),
      resolveAccountId: (request) => {
        const id = request.accountPrincipal?.authentication.accountId;
        if (!id) throw new Error('account_required');
        return id;
      },
      verifyResourceUse: async (accountId, resourceId) =>
        !('refused' in (await guard({ accountId, resourceId })))
    });
    routes.addHook('onRequest', async (request) => {
      if (request.headers.upgrade?.toLowerCase() !== 'websocket') return;
      const token = readSessionToken(request.headers.cookie, cookieName),
        accountId = request.accountPrincipal?.authentication.accountId;
      // Revoke the transport when the login session expires or is withdrawn.
      const timer = setInterval(() => {
        void (async () => {
          if (
            !token ||
            !accountId ||
            (await resolve(token))?.authentication.accountId !== accountId
          )
            request.raw.socket.destroy();
        })().catch(() => request.raw.socket.destroy());
      }, 1000);
      timer.unref();
      request.raw.socket.once('close', () => clearInterval(timer));
    });
  });
  app.server.on('upgrade', (request, socket, head) => {
    if ((request.url ?? '').split('?')[0] === INTERACTION_VIEW_PATH)
      dispatch.emit('upgrade', request, socket, head);
  });
}
