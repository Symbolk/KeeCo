import { afterEach, describe, expect, it, vi } from 'vitest';
import Fastify from 'fastify';
import { Context } from '@keeco/cordis';
import { newEntityId } from '@keeco/ids';
import {
  createGenuiPlugin,
  InMemoryGenuiStore,
  baiduSearchProtocol,
  type SurfaceActionHandler
} from '@keeco/genui';
import { InMemorySessionStore } from '@keeco/session';
import { registerGenuiRoutes } from '../apps/api/src/genui.js';

const cleanup: (() => Promise<unknown> | unknown)[] = [];
afterEach(async () => {
  for (const close of cleanup.splice(0).reverse()) await close();
});
const scope = { tenantId: 'personal' };
const actor = { type: 'human' as const, id: 'person' };
async function setup(handlers?: ReadonlyMap<string, SurfaceActionHandler>) {
  const ctx = new Context();
  cleanup.push(() => ctx.fiber.dispose());
  await ctx.plugin(createGenuiPlugin());
  const store = new InMemorySessionStore();
  const sessionId = newEntityId();
  await store.createSession({
    ...scope,
    sessionId,
    workspaceId: 'default',
    ownerType: 'human',
    ownerId: actor.id,
    title: 'GenUI',
    now: new Date()
  });
  const data = new InMemoryGenuiStore();
  ctx.genui.bindSession({
    store,
    surfaces: data,
    provenance: async () => 1,
    ...(handlers ? { handlers } : {})
  });
  return { ctx, store, data, sessionId };
}

describe('ctx.genui', () => {
  it('retires old prompt writes while preserving historical action receipts', async () => {
    const { ctx, sessionId, data } = await setup();
    const prepared = ctx.genui.prepare(
      ctx.genui.list().find((p) => p.protocol === 'user.prompt')!.example
    );
    const surfaceId = newEntityId();
    const action = {
      actionKey: 'session.input',
      label: '回应',
      actionToken: 'old-prompt-token',
      expiresAt: new Date(Date.now() + 60000).toISOString()
    };
    await data.insertSurface({
      ...scope,
      sessionId,
      surfaceId,
      schemaVersion: 1,
      dataRevision: 0,
      rendererKey: prepared.rendererKey,
      components: prepared.components,
      actions: [action],
      now: new Date()
    });
    expect(await ctx.genui.get(scope, actor, surfaceId)).toMatchObject({ surfaceId });
    const request = {
      actionKey: action.actionKey,
      actionToken: action.actionToken,
      baseDataRevision: 0,
      params: { text: '旧回答' }
    };
    expect(await ctx.genui.act(scope, actor, surfaceId, request)).toEqual({ outcome: 'rejected' });
    await data.recordExecution({
      ...scope,
      sessionId,
      surfaceId,
      actionToken: action.actionToken,
      actionKey: action.actionKey,
      draftParams: null,
      baseDataRevision: 0,
      outcome: 'accepted',
      inputRef: 'historical-input',
      now: new Date()
    });
    expect(await ctx.genui.act(scope, actor, surfaceId, request)).toEqual({
      outcome: 'duplicate',
      inputRef: 'historical-input'
    });
  });
  it.each([
    ['companion.prompt', null],
    ['genui:user.prompt@1.0.0', 'existing-input']
  ])('recovers %s receipts without submitting another response', async (rendererKey, inputRef) => {
    const submit = vi.fn(async () => ({ inputRef: 'unexpected-input' }));
    const handler = Object.assign(submit, {
      replaySafe: true,
      reconcile: vi.fn(async () => (inputRef ? { inputRef } : null))
    });
    const { ctx, data, sessionId } = await setup(new Map([['session.input', handler]]));
    const surfaceId = newEntityId();
    const now = new Date();
    const { components } = ctx.genui.prepare(
      ctx.genui.list().find((protocol) => protocol.protocol === 'user.prompt')!.example
    );
    const action = {
      actionKey: 'session.input',
      label: '回应',
      actionToken: 'old-pending-prompt',
      expiresAt: new Date(now.getTime() + 60_000).toISOString()
    };
    await data.insertSurface({
      ...scope,
      sessionId,
      surfaceId,
      schemaVersion: 1,
      dataRevision: 0,
      rendererKey,
      components,
      actions: [action],
      now
    });
    expect(
      await data.claimAction({
        ...scope,
        sessionId,
        surfaceId,
        actionToken: action.actionToken,
        actionKey: action.actionKey,
        draftParams: { actor, params: { text: '旧回答' } },
        baseDataRevision: 0,
        now: new Date(now.getTime() - 31_000)
      })
    ).toBe('claimed');

    const outcome = inputRef ? 'accepted' : 'rejected';
    expect(await ctx.genui.recoverPending()).toEqual([
      { actionToken: action.actionToken, outcome }
    ]);
    expect(handler.reconcile).toHaveBeenCalled();
    expect(submit).not.toHaveBeenCalled();
    expect(await data.getExecution(scope, action.actionToken)).toMatchObject({
      outcome,
      ...(inputRef ? { inputRef } : {})
    });
    expect(await ctx.genui.recoverPending()).toEqual([]);
  });

  it('owns the catalog, exact version compilation, publication and history', async () => {
    const { ctx, sessionId, data } = await setup();
    expect(ctx.genui.list().map((p) => p.protocol)).toEqual([
      'baidu.search',
      'a2ui',
      'user.prompt',
      'permission.request'
    ]);
    const prepared = ctx.genui.prepare({
      protocol: 'baidu.search',
      version: '1.0.0',
      data: { query: '百度 & UI' }
    });
    expect(prepared).toEqual({
      rendererKey: 'genui:baidu.search@1.0.0',
      components: [{ component: 'web_search', engine: 'baidu', query: '百度 & UI' }]
    });
    const result = await ctx.genui.publish(scope, actor, sessionId, prepared);
    expect(result.outcome).toBe('published');
    if (result.outcome !== 'published') throw new Error(result.message);
    expect(result.surface.surfaceId).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/
    );
    expect(await data.getSurface(scope, result.surface.surfaceId)).toEqual(result.surface);
    expect(
      await ctx.genui.get(scope, { type: 'human', id: 'stranger' }, result.surface.surfaceId)
    ).toBeNull();
    expect(await ctx.genui.get(scope, actor, result.surface.surfaceId)).toEqual(result.surface);
    expect(() =>
      ctx.genui.prepare({ protocol: 'baidu.search', version: '2.0.0', data: {} })
    ).toThrow('unavailable');
    expect(() =>
      ctx.genui.prepare({
        protocol: 'baidu.search',
        version: '1.0.0',
        data: { query: 'a', url: 'javascript:alert(1)' }
      })
    ).toThrow();
  });

  it('removes plugin protocol contributions on unload without deleting historical cards', async () => {
    const { ctx, sessionId } = await setup();
    const fiber = await ctx.plugin({
      name: 'test-genui-provider',
      inject: ['genui'],
      apply(child) {
        child.genui.register({
          ...baiduSearchProtocol,
          descriptor: { ...baiduSearchProtocol.descriptor, protocol: 'test.search' }
        });
      }
    });
    expect(ctx.genui.list().some((p) => p.protocol === 'test.search')).toBe(true);
    const published = await ctx.genui.publish(
      scope,
      actor,
      sessionId,
      ctx.genui.prepare({ protocol: 'test.search', version: '1.0.0', data: { query: 'hello' } })
    );
    if (published.outcome !== 'published') throw new Error(published.message);
    await fiber.dispose();
    expect(ctx.genui.list().some((p) => p.protocol === 'test.search')).toBe(false);
    expect(() =>
      ctx.genui.prepare({ protocol: 'test.search', version: '1.0.0', data: {} })
    ).toThrow('unavailable');
    expect(
      (await ctx.genui.get(scope, actor, published.surface.surfaceId))?.components[0]?.component
    ).toBe('web_search');
  });

  it('validates A2UI and refuses actions without an admitted handler', async () => {
    const { ctx, sessionId } = await setup();
    const a2ui = ctx.genui.list().find((p) => p.protocol === 'a2ui')!;
    expect(
      (await ctx.genui.publish(scope, actor, sessionId, ctx.genui.prepare(a2ui.example))).outcome
    ).toBe('published');
    const prompt = ctx.genui.list().find((p) => p.protocol === 'user.prompt')!;
    expect(
      (await ctx.genui.publish(scope, actor, sessionId, ctx.genui.prepare(prompt.example))).outcome
    ).toBe('refused');
    expect(
      (
        await ctx.genui.publish(
          scope,
          actor,
          sessionId,
          ctx.genui.prepare({
            protocol: 'a2ui',
            version: '0.9.0',
            data: { jsonl: '{"html":"<script>"}' }
          })
        )
      ).outcome
    ).toBe('refused');
  });

  it('routes catalog and cards through the authenticated GenUI API with old read compatibility', async () => {
    const { ctx, sessionId } = await setup();
    const app = Fastify();
    cleanup.push(() => app.close());
    registerGenuiRoutes(app, {
      genui: ctx.genui,
      workspaceId: 'default',
      resolveActor: (request) =>
        request.headers['x-user'] ? { ...scope, userId: String(request.headers['x-user']) } : null
    });
    expect((await app.inject('/api/v1/genui/protocols')).statusCode).toBe(401);
    const headers = { 'x-user': actor.id };
    expect(
      (await app.inject({ url: '/api/v1/genui/protocols', headers })).json().items
    ).toHaveLength(4);
    const response = await app.inject({
      method: 'POST',
      url: `/api/v1/genui/sessions/${sessionId}/surfaces`,
      headers,
      payload: baiduSearchProtocol.descriptor.example
    });
    expect(response.statusCode).toBe(201);
    const surfaceId = response.json().surface.surfaceId;
    for (const prefix of ['/api/v1/genui/surfaces/', '/api/v1/surfaces/']) {
      expect(
        (await app.inject({ url: prefix + surfaceId, headers })).json().surface.components[0].engine
      ).toBe('baidu');
      expect(
        (await app.inject({ url: prefix + surfaceId, headers: { 'x-user': 'other' } })).statusCode
      ).toBe(404);
    }
    expect(
      (
        await app.inject({
          method: 'POST',
          url: `/api/v1/genui/sessions/${sessionId}/surfaces`,
          headers: { 'x-user': 'other' },
          payload: baiduSearchProtocol.descriptor.example
        })
      ).statusCode
    ).toBe(403);
  });

  it('requires real human permission decisions and delegates exact digests to the owner', async () => {
    const { ctx } = await setup();
    const permission = vi.fn(async () => ({ ok: false, reason: 'digest-mismatch' }));
    ctx.genui.interactions.bind({ permission });
    const input = {
      runId: 'run',
      callId: 'call',
      requestDigest: 'exact-digest',
      decision: 'approved' as const,
      principal: {
        tenantId: 'personal',
        workspaceId: 'default',
        subject: { kind: 'user' as const, id: 'person' },
        source: 'http-session' as const,
        delegatedBy: null
      }
    };
    expect(await ctx.genui.interactions.decidePermission(input)).toEqual({
      ok: false,
      reason: 'digest-mismatch'
    });
    expect(permission).toHaveBeenCalledWith(input);
    expect(() =>
      ctx.genui.interactions.decidePermission({
        ...input,
        principal: { ...input.principal, subject: { kind: 'service', id: 'model' } }
      })
    ).toThrow('human');
    expect(permission).toHaveBeenCalledTimes(1);
    expect(() =>
      ctx.genui.prepare({ protocol: 'permission.request', version: '1.0.0', data: {} })
    ).toThrow('pending_execution_request');
  });
});
