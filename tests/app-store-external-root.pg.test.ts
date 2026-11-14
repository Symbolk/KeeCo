import { itWithExternalScanner as it } from './helpers/real-external-scanner.js';
import { expect } from 'vitest';
import { newEntityId } from '@keeco/ids';
import { resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { cloudCredentialWorld } from './helpers/cloud-credentials.js';
import { externalPackage, externalStatus } from './helpers/app-store-external.js';

it('runs real Web account intake, encrypted private artifact isolation, explicit public update, per-version privacy and restart replay', async () => {
  const world = await cloudCredentialWorld({
    appStoreScanner: {
      toolDirectory: resolve('.local/app-store-scanner/tools'),
      tempDirectory: tmpdir()
    }
  });
  try {
    async function account(email: string) {
      const password = 'isolated-external-publishing-123';
      const registration = await world.app.inject({
        method: 'POST',
        url: '/api/v1/auth/register',
        payload: { email, password }
      });
      expect(registration.statusCode, registration.body).toBe(201);
      const login = await world.app.inject({
        method: 'POST',
        url: '/api/v1/auth/login',
        payload: { email, password }
      });
      expect(login.statusCode, login.body).toBe(200);
      return {
        accountId: registration.json().accountId,
        headers: { cookie: world.cookieOf(login), origin: 'http://localhost' }
      };
    }
    const publisher = await account('external-publisher@example.test'),
      reader = await account('external-reader@example.test');
    const input = externalPackage();
    const post = await world.app.inject({
      method: 'POST',
      url: '/api/v1/plugin-resources/external-publications',
      headers: publisher.headers,
      payload: input
    });
    expect(post.statusCode, post.body).toBe(202);
    const first = await externalStatus(world.app, publisher.headers, post.json().id);
    expect(first.status, JSON.stringify(first)).toBe('published');
    expect(first.scan.status).toBe('passed');
    const itemId = first.components[0].itemId,
      versionId = first.components[0].versionId;
    const catalog = world.runtime.context.pluginResources.catalog;
    const outsider = { kind: 'account' as const, id: reader.accountId };
    expect(await catalog.getItem(outsider, itemId)).toBeNull();
    const artifacts = await world.pool.query(
      'SELECT a.id,a.tenant_id,a.created_by FROM artifacts a JOIN plugin_resource_external_artifacts f ON f.artifact_id=a.id WHERE f.job_id=$1',
      [first.id]
    );
    expect(artifacts.rows).toHaveLength(2);
    for (const row of artifacts.rows) {
      const get = await world.app.inject({
        method: 'GET',
        url: `/api/v1/artifacts/${row.id}/content`,
        headers: publisher.headers
      });
      expect(get.statusCode, get.body).toBe(404);
    }
    const list = await world.app.inject({
      method: 'GET',
      url: '/api/v1/artifacts',
      headers: publisher.headers
    });
    expect(list.statusCode, list.body).toBe(200);
    const visibleIds = list.json().data.map((artifact: { id: string }) => artifact.id);
    for (const artifact of artifacts.rows) expect(visibleIds).not.toContain(artifact.id);
    const wrong = await world.app.inject({
      method: 'POST',
      url: '/api/v1/plugin-resources/external-publications',
      headers: reader.headers,
      payload: { ...input, sourceId: first.sourceId, idempotencyKey: 'wrong-owner' }
    });
    expect(wrong.statusCode).toBe(404);
    for (const extra of [
      { owner: outsider },
      { tenantId: artifacts.rows[0].tenant_id },
      { scan: { outcome: 'passed' } },
      { signature: { verified: true } }
    ]) {
      const denied = await world.app.inject({
        method: 'POST',
        url: '/api/v1/plugin-resources/external-publications',
        headers: publisher.headers,
        payload: { ...input, ...extra }
      });
      expect(denied.statusCode).toBe(400);
    }
    const publicInput = {
      ...input,
      idempotencyKey: 'explicit-public',
      sourceId: first.sourceId,
      visibility: 'public',
      components: input.components.map((c) => ({ ...c, label: '2.0.0' }))
    };
    const update = await world.app.inject({
      method: 'POST',
      url: '/api/v1/plugin-resources/external-publications',
      headers: publisher.headers,
      payload: publicInput
    });
    expect(update.statusCode, update.body).toBe(202);
    const second = await externalStatus(world.app, publisher.headers, update.json().id);
    expect(second.status, JSON.stringify(second)).toBe('published');
    expect(second.components[0].itemId).toBe(itemId);
    expect((await catalog.getItem(outsider, itemId))?.head.versionId).toBe(
      second.components[0].versionId
    );
    expect(await catalog.getVersion(outsider, itemId, versionId)).toBeNull();
    const partitions = await world.pool.query(
      'SELECT DISTINCT a.tenant_id FROM artifacts a JOIN plugin_resource_external_artifacts f ON f.artifact_id=a.id WHERE f.job_id IN ($1,$2)',
      [first.id, second.id]
    );
    expect(partitions.rows).toHaveLength(1);
    await world.restart();
    const replay = await world.app.inject({
      method: 'POST',
      url: '/api/v1/plugin-resources/external-publications',
      headers: publisher.headers,
      payload: publicInput
    });
    expect(replay.statusCode, replay.body).toBe(202);
    expect(replay.json()).toEqual(second);
  } finally {
    await world.close();
  }
}, 90000);

it('keeps retained PG sources fenced on revocation and concurrent first-intake partition allocation', async () => {
  const world = await cloudCredentialWorld({
    appStoreScanner: {
      toolDirectory: resolve('.local/app-store-scanner/tools'),
      tempDirectory: tmpdir()
    }
  });
  try {
    const email = 'external-revocation@example.test',
      password = 'isolated-source-control-123';
    const registered = await world.app.inject({
      method: 'POST',
      url: '/api/v1/auth/register',
      payload: { email, password }
    });
    expect(registered.statusCode).toBe(201);
    const login = await world.app.inject({
      method: 'POST',
      url: '/api/v1/auth/login',
      payload: { email, password }
    });
    const headers = { cookie: world.cookieOf(login), origin: 'http://localhost' };
    const input = externalPackage();
    const submissions = await Promise.all(
      [input, { ...input, idempotencyKey: 'second-lineage' }].map((payload) =>
        world.app.inject({
          method: 'POST',
          url: '/api/v1/plugin-resources/external-publications',
          headers,
          payload
        })
      )
    );
    for (const submission of submissions) expect(submission.statusCode, submission.body).toBe(202);
    const partitions = await world.pool.query(
      'SELECT partition_id FROM plugin_resource_external_partitions WHERE owner_id=$1',
      [registered.json().accountId]
    );
    expect(partitions.rows).toHaveLength(1);
    const done = await externalStatus(world.app, headers, submissions[0]!.json().id);
    expect(done.status).toBe('published');
    const c = done.components[0],
      planInput = {
        itemId: c.itemId,
        versionId: c.versionId,
        host: 'web' as const,
        versionPolicy: 'fixed' as const,
        configuration: []
      };
    const plan = await world.app.inject({
      method: 'POST',
      url: '/api/v1/plugin-resources/plans',
      headers,
      payload: planInput
    });
    expect(plan.statusCode, plan.body).toBe(503);
    expect(plan.json().error.code).toBe('app_store_host_unavailable');
    expect((await world.pool.query('SELECT id FROM plugin_resource_install_plans')).rows).toEqual(
      []
    );
    // Protocol fixture only: tests retained source rejection, never a running Web host.
    const trustedPlan = await world.runtime.context.pluginResources.installations.createPlan(
      { kind: 'account', id: registered.json().accountId },
      planInput,
      { kind: 'server-service', host: 'web', hostId: newEntityId() }
    );
    const revoke = await world.app.inject({
      method: 'POST',
      url: `/api/v1/plugin-resources/external-publications/${done.id}/revoke`,
      headers,
      payload: {}
    });
    expect(revoke.statusCode, revoke.body).toBe(200);
    const blocked = await world.app.inject({
      method: 'POST',
      url: '/api/v1/plugin-resources/plans',
      headers,
      payload: planInput
    });
    expect(blocked.statusCode).toBe(503);
    expect(blocked.json().error.code).toBe('app_store_host_unavailable');
    const commit = await world.app.inject({
      method: 'POST',
      url: `/api/v1/plugin-resources/plans/${trustedPlan.id}/commit`,
      headers,
      payload: { idempotencyKey: 'revoked-commit' }
    });
    expect(commit.statusCode).toBe(403);
    const rescanned = await world.app.inject({
      method: 'POST',
      url: `/api/v1/plugin-resources/external-publications/${done.id}/rescan`,
      headers,
      payload: {}
    });
    expect(rescanned.statusCode).toBe(409);
  } finally {
    await world.close();
  }
}, 90000);
