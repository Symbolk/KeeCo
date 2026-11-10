import type { FastifyInstance, FastifyRequest } from 'fastify';
import { AppStoreError } from '@keeco/app-store';
import { SqliteOwnerError } from '@keeco/storage';
import { z } from 'zod';
import type { CapabilityPermissions } from '@keeco/execution-plane';

function requestInput<T>(schema: z.ZodType<T>, value: unknown): T {
  const parsed = schema.safeParse(value);
  if (!parsed.success)
    throw Object.assign(new Error('invalid_application_permission_request'), { statusCode: 400 });
  return parsed.data;
}

/** Application policy uses the existing authorization authority; the host resolves its policy key. */
export function registerApplicationPermissionRoutes(
  app: FastifyInstance,
  permissions: CapabilityPermissions,
  recover: (ownerId: string, itemId: string) => Promise<void>,
  update?: {
    plan(
      ownerId: string,
      itemId: string,
      versionId: string,
      expectedRevision: number
    ): Promise<unknown>;
    commit(ownerId: string, itemId: string, planId: string, key: string): Promise<unknown>;
  }
) {
  const resolve = async (request: FastifyRequest) => {
    const actor = request.localActor;
    if (!actor) throw Object.assign(new Error('local_owner_required'), { statusCode: 403 });
    const parsed = z.uuid().safeParse((request.params as { id: string }).id);
    if (!parsed.success) throw Object.assign(new Error('invalid_application'), { statusCode: 400 });
    const policy = await permissions.applicationPolicy(actor.userId, parsed.data).catch((error) => {
      if (error instanceof Error && error.message === 'application_policy_unavailable')
        throw Object.assign(new Error('application_permission_out_of_scope'), { statusCode: 403 });
      throw error;
    });
    return { actor, policy };
  };
  const base = '/api/v1/app-store/items/:id/permissions';
  registerApplicationSettingsRoutes(app, async (request) => {
    const { actor, policy } = await resolve(request);
    return { permissions, source: actor.userId, policy };
  });
  app.post(`${base}/recover`, async (request) => {
    const { actor, policy } = await resolve(request);
    requestInput(z.strictObject({}), request.body);
    await permissions.withApplicationPolicy(actor.userId, policy.capabilities[0]!, () =>
      recover(actor.ownerId, (request.params as { id: string }).id)
    );
    return { ok: true };
  });
  if (update) {
    app.post(`${base}/update-plan`, async (request) => {
      const { actor } = await resolve(request);
      const body = requestInput(
        z.strictObject({ versionId: z.uuid(), expectedRevision: z.number().int().positive() }),
        request.body
      );
      return mutation(() =>
        update.plan(
          actor.ownerId,
          (request.params as { id: string }).id,
          body.versionId,
          body.expectedRevision
        )
      );
    });
    app.post(`${base}/update`, async (request) => {
      const { actor } = await resolve(request);
      const body = requestInput(
        z.strictObject({ planId: z.uuid(), idempotencyKey: z.string().trim().min(1).max(200) }),
        request.body
      );
      return mutation(() =>
        update.commit(
          actor.ownerId,
          (request.params as { id: string }).id,
          body.planId,
          body.idempotencyKey
        )
      );
    });
  }
}

async function mutation<T>(action: () => Promise<T>): Promise<T> {
  try {
    return await action();
  } catch (error) {
    if (
      (error instanceof AppStoreError &&
        ['app_store_revision_conflict', 'app_store_operation_pending'].includes(error.code)) ||
      (error instanceof SqliteOwnerError && error.code === 'sqlite_compare_and_swap_failed') ||
      (error instanceof Error &&
        [
          'capability_setting_conflict',
          'capability_definition_changed',
          'policy_evidence_changed',
          'capability_authorization_unavailable',
          'permission_scope_changed'
        ].includes(error.message))
    )
      throw Object.assign(new Error('权限状态已变更，请刷新后重试。'), { statusCode: 409 });
    throw error;
  }
}

export function registerApplicationSettingsRoutes(
  app: FastifyInstance,
  owner: (
    request: FastifyRequest,
    itemId: string
  ) => Promise<{
    permissions: CapabilityPermissions;
    source: import('@keeco/identity').IdentityAuthentication;
    policy: { key: string; capabilities: readonly string[] };
  }>
) {
  const base = '/api/v1/app-store/items/:id/permissions';
  const resolve = (request: FastifyRequest) =>
    owner(request, requestInput(z.uuid(), (request.params as { id: string }).id));
  app.get(base, async (request) => {
    const { permissions, source, policy } = await resolve(request);
    const snapshot = await permissions.snapshot(source, policy.key);
    return {
      ...snapshot,
      capabilities: snapshot.capabilities.filter((item) => policy.capabilities.includes(item.id)),
      grants: snapshot.grants.filter((item) => item.executorKey === policy.key),
      executors: [],
      executorNames: {}
    };
  });
  const item = z.strictObject({
    capability: z.string(),
    revision: z.number().int().nonnegative(),
    definitionDigest: z.string().regex(/^[a-f0-9]{64}$/)
  });
  app.post(`${base}/mode`, async (request, reply) => {
    const { permissions, source, policy } = await resolve(request);
    const body = requestInput(
      item.extend({ mode: z.enum(['unset', 'allow', 'deny']) }),
      request.body
    );
    if (!policy.capabilities.includes(body.capability))
      return reply.code(403).send({ error: { code: 'application_permission_out_of_scope' } });
    return mutation(() => permissions.setMode(source, body, body.mode, policy.key));
  });
  app.post(`${base}/batch`, async (request, reply) => {
    const { permissions, source, policy } = await resolve(request);
    const body = requestInput(
      z.strictObject({
        enabled: z.boolean(),
        items: z.array(item).min(1).max(policy.capabilities.length)
      }),
      request.body
    );
    if (
      new Set(body.items.map((item) => item.capability)).size !== body.items.length ||
      body.items.some((item) => !policy.capabilities.includes(item.capability))
    )
      return reply.code(403).send({ error: { code: 'application_permission_out_of_scope' } });
    return mutation(() =>
      permissions.setEnabledBatch(source, body.items, body.enabled, policy.key)
    );
  });
}
