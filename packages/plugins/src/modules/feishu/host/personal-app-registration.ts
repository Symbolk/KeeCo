import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import type { Principal, FeishuWebRegistration } from '@keeco/contracts';
import { credentialKey, type CredentialStore } from '@keeco/credentials';
import { newEntityId } from '@keeco/ids';
import {
  ConnectionManagementError,
  runWithAuthorizedFetch,
  type EgressService,
  type ConnectionsHost
} from '@keeco/connections';
import {
  createFeishuApi,
  createFeishuWebAuthorization,
  feishuAppInput,
  webChallenge
} from '@keeco/plugins/feishu';

type Owner = Extract<Principal, { kind: 'local-owner' | 'account' }>;
type Options = {
  principalOf(request: FastifyRequest): Principal | null;
  capture(principal: Owner, installationId: string): Promise<() => Promise<void>>;
  credentials: CredentialStore;
  connections: ConnectionsHost;
  egress: EgressService;
};
const attempt = z.object({ id: z.uuidv7() });
const lease = z.object({ token: z.uuidv7(), until: z.number() });
const state = z.discriminatedUnion('phase', [
  attempt.extend({ phase: z.literal('starting'), lease }),
  attempt.extend({ phase: z.literal('waiting'), challenge: webChallenge, lease: lease.optional() }),
  attempt.extend({ phase: z.literal('approved'), app: feishuAppInput }),
  attempt.extend({ phase: z.literal('saved'), appId: z.uuidv7() }),
  attempt.extend({ phase: z.literal('failed') })
]);
type State = z.infer<typeof state>;
const input = z.discriminatedUnion('action', [
  z.strictObject({ action: z.literal('start') }),
  z.strictObject({ action: z.literal('poll'), attemptId: z.uuidv7() })
]);

/** Feishu registers the personal OAuth client in its own browser. Only the host handles its secret. */
export function registerFeishuPersonalAppRoute(app: FastifyInstance, options: Options) {
  app.post(
    '/api/v1/standard-plugins/installations/:id/feishu-personal-app',
    { logLevel: 'silent' },
    async (request, reply) => {
      reply.header('Cache-Control', 'private, no-store');
      let sameOrigin = false;
      try {
        const origin = new URL(request.headers.origin ?? '');
        sameOrigin =
          ['http:', 'https:'].includes(origin.protocol) && origin.host === request.headers.host;
      } catch {
        // A missing or malformed Origin cannot start or advance registration.
      }
      if (!sameOrigin) return reply.code(403).send();
      const principal = options.principalOf(request);
      if (!principal) return reply.code(401).send();
      if (principal.kind !== 'account' && principal.kind !== 'local-owner')
        return reply.code(403).send();
      const id = z.uuidv7().safeParse((request.params as { id: string }).id);
      const command = input.safeParse(request.body);
      if (!id.success || !command.success) return reply.code(400).send();
      const verify = await options.capture(principal, id.data);
      const { auth, management } = options.connections;
      if (!auth || !management) return reply.code(503).send();
      const tenant = principal.scope.tenantId;
      const key = credentialKey(
        'feishu-web-registration',
        principal.kind +
          '-' +
          (principal.kind === 'local-owner' ? principal.ownerId : principal.accountId) +
          '-' +
          principal.scope.userId +
          '-' +
          id.data
      );
      const registrationFailed = () =>
        reply.code(409).send({
          error: {
            code: 'feishu_personal_app_registration_failed',
            message: '飞书网页登记未完成，请重新授权。'
          }
        });
      try {
        await management.authorizeAppSave(principal, 'personal');
        const provider = options.connections.registry.providerOf('feishu');
        const lifetime = options.connections.registry.providerSignal('feishu');
        const supportsRegistration = options.connections
          .providerCatalog()
          .some(
            (entry) =>
              entry.providerId === 'feishu' && entry.personalAppClientTypes.includes('confidential')
          );
        if (!provider || !lifetime || !supportsRegistration)
          return reply.code(503).send({
            error: {
              code: 'feishu_registration_unavailable',
              message: '当前宿主无法保管飞书应用凭据。'
            }
          });
        const availableApps =
          command.data.action === 'start' ? await auth.listAppsFor(principal) : [];
        const token = newEntityId();
        let saved = state.parse(
          await options.credentials.modifyRecord(tenant, key, (raw) => {
            const current = raw === undefined ? undefined : state.parse(raw);
            if (command.data.action === 'poll' && current?.id !== command.data.attemptId)
              throw new Error('registration_changed');
            const now = Date.now();
            const lease = { token, until: now + 45000 };
            if (current?.phase === 'starting')
              return current.lease.until > now ? undefined : { ...current, lease };
            if (current?.phase === 'waiting' && current.challenge.expiresAt > now) {
              return current.challenge.nextPollAt > now ||
                (current.lease && current.lease.until > now)
                ? undefined
                : { ...current, lease };
            }
            if (
              current?.phase === 'approved' ||
              (current?.phase === 'saved' &&
                (command.data.action === 'poll' ||
                  availableApps.some(
                    (app) => app.appId === current.appId && app.status === 'active'
                  )))
            )
              return undefined;
            if (command.data.action === 'poll')
              return { id: command.data.attemptId, phase: 'failed' };
            return { phase: 'starting', id: newEntityId(), lease };
          })
        );
        // Never hold a credential transaction during provider requests or their audit writes.
        if (
          (saved.phase === 'starting' || saved.phase === 'waiting') &&
          saved.lease?.token === token
        ) {
          const fetch = options.egress.bind({
            activity: 'authentication',
            refresh: false,
            tenantId: tenant,
            signal: lifetime,
            connectionId: 'attempt:' + saved.id,
            provider,
            call: { runId: 'connections-auth', callId: saved.id },
            obligations: [],
            operation: {
              id: 'feishu.register-personal-app',
              title: '登记飞书个人应用',
              version: '1.0.0',
              effect: 'external-unknown',
              requiredScopes: [],
              dataClasses: [],
              resourceType: 'connections.app',
              inputSchema: {},
              timeoutMs: 15000
            },
            credential: {
              read: async () => {
                await verify();
                await management.authorizeAppSave(principal, 'personal');
                return null;
              }
            }
          });
          const web = createFeishuWebAuthorization(createFeishuApi(fetch));
          const claimed = saved;
          const next = await runWithAuthorizedFetch(fetch, async (): Promise<State> => {
            if (claimed.phase === 'starting')
              return { phase: 'waiting', id: claimed.id, challenge: await web.begin() };
            const challenge = claimed.challenge;
            const result = await web.poll(challenge);
            if (challenge.expiresAt <= Date.now()) return { phase: 'failed', id: claimed.id };
            if (result.kind === 'configured')
              return { phase: 'approved', id: claimed.id, app: feishuAppInput.parse(result.app) };
            if (result.kind !== 'pending') return { phase: 'failed', id: claimed.id };
            const interval = challenge.interval + (result.slowDown ? 5000 : 0);
            return {
              phase: 'waiting',
              id: claimed.id,
              challenge: { ...challenge, interval, nextPollAt: Date.now() + interval }
            };
          }).catch((): State => ({ phase: 'failed', id: claimed.id }));
          saved = state.parse(
            await options.credentials.modifyRecord(tenant, key, (raw) => {
              const current = state.parse(raw);
              if (current.id !== claimed.id) throw new Error('registration_changed');
              return (current.phase === 'starting' || current.phase === 'waiting') &&
                current.lease?.token === token
                ? next
                : undefined;
            })
          );
        }
        await verify();
        if (saved.phase === 'starting')
          return {
            phase: 'starting',
            attemptId: saved.id,
            intervalMs: 1000
          } satisfies FeishuWebRegistration;
        if (saved.phase === 'failed') return registrationFailed();
        if (saved.phase === 'waiting')
          return {
            phase: 'waiting',
            attemptId: saved.id,
            url: saved.challenge.authorizeUrl,
            intervalMs: saved.challenge.interval
          } satisfies FeishuWebRegistration;
        if (saved.phase === 'saved')
          return { phase: 'ready', appId: saved.appId } satisfies FeishuWebRegistration;
        // saveAppFor writes its own credential record; run it outside the challenge mutation.
        await management.authorizeAppSave(principal, 'personal');
        await verify();
        const registered = await auth.saveAppFor(principal, {
          providerId: 'feishu',
          appType: 'personal',
          clientType: 'confidential',
          ...saved.app,
          redirectUris: []
        });
        await options.credentials.modifyRecord(tenant, key, (raw) => {
          const current = state.parse(raw);
          if (current.id !== saved.id) throw new Error('registration_changed');
          return { phase: 'saved', id: saved.id, appId: registered.appId };
        });
        await verify();
        return { phase: 'ready', appId: registered.appId } satisfies FeishuWebRegistration;
      } catch (error) {
        if (error instanceof ConnectionManagementError)
          return reply
            .code(error.status)
            .send({ error: { code: error.code, message: error.message } });
        return registrationFailed();
      }
    }
  );
}
