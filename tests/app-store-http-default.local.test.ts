import { randomBytes } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { configSchema } from '@keeco/config';
import { newEntityId } from '@keeco/ids';
import { httpAppDescription } from '@keeco/plugins/composition';
import { appStoreCredentialOptionsSchema } from '@keeco/contracts';
import { SqliteAuthorityCeilingSource } from '@keeco/identity';
import { buildExecutionBinding } from '@keeco/agent-runtime';
import { SqliteConnectionCoreStore } from '@keeco/connections';
import { startPersonalLocal } from '../apps/api/src/local-entry.js';
import { LocalHttpApplicationExecution } from '../apps/api/src/app-store-http-execution.js';

it('uses the real local owner and original HTTP authorization for scoped secret references', async () => {
  const root = await mkdtemp(join(tmpdir(), 'keeco-http-store-root-'));
  const key = randomBytes(32);
  const config = configSchema.parse({
    identity: {
      mode: 'local-default',
      localOrigin: 'http://127.0.0.1',
      cookieName: 'isolated_http_store'
    },
    personal: { dataRoot: join(root, 'data') },
    artifacts: { directory: join(root, 'attachments') },
    logging: { level: 'silent' }
  });
  let host: Awaited<ReturnType<typeof startPersonalLocal>> | undefined;
  try {
    host = await startPersonalLocal(config, {
      admissionRuns: true,
      userTerminalHome: join(root, 'home'),
      hostKey: {
        id: 'isolated',
        state: async () => 'available',
        current: async () => ({ keyId: 'isolated', key }),
        historical: async () => null,
        close: async () => {}
      }
    });
    const boot = await host.owners.bootstrap({ ip: '127.0.0.1', userAgent: 'isolated' });
    const headers = {
      host: '127.0.0.1',
      origin: 'http://127.0.0.1',
      cookie: `isolated_http_store=${boot.token}`
    };
    const get = (url: string) => host!.app.inject({ url, headers });
    const post = (url: string, payload: Record<string, unknown>) =>
      host!.app.inject({ method: 'POST', url, headers, payload });
    const catalog = await get('/api/v1/app-store/items?category=external-app');
    expect(catalog.statusCode, catalog.body).toBe(200);
    expect(
      catalog.json().some((entry: { item: { name: string } }) => entry.item.name === 'HTTP 服务')
    ).toBe(false);
    // Retained technical source is deliberately unlisted; this protocol test
    // addresses its original identity rather than adding it to the public catalogue.
    const definition = httpAppDescription();
    const item = (await host.runtime.context.appStore.catalog.findSource(
      { kind: 'local-owner', id: (await host.owners.current())!.ownerId },
      definition.sourceIdentity,
      definition.sourceKey,
      definition.revision
    ))!.item;
    const optionsPath = `/api/v1/app-store/items/${item.id}/credential-options?configurationKey=credential`;
    const catalogDetail = await get(`/api/v1/app-store/items/${item.id}`);
    const declarations = await post('/api/v1/app-store/configuration-graph', {
      itemId: item.id,
      versionId: catalogDetail.json().version.id,
      host: 'desktop'
    });
    expect(declarations.statusCode, declarations.body).toBe(200);
    expect(declarations.json().graph).toEqual([
      {
        itemId: item.id,
        versionId: catalogDetail.json().version.id,
        artifactDigest: catalogDetail.json().version.artifactDigest,
        name: 'HTTP 服务',
        kind: 'external-app',
        dependencies: [],
        configuration: [{ key: 'credential', kind: 'secret-reference', required: true }]
      }
    ]);
    expect(appStoreCredentialOptionsSchema.parse((await get(optionsPath)).json())).toEqual({
      configurationKey: 'credential',
      options: [],
      selected: null
    });
    const begun = await post('/api/v1/connections/attempts', {
      providerId: 'http-request',
      authMethod: 'secret-input',
      requestedScopes: ['http.request']
    });
    expect(begun.statusCode, begun.body).toBe(200);
    const completed = await post(
      `/api/v1/connections/attempts/${begun.json().attemptId}/continue`,
      {
        kind: 'secrets',
        values: { audience: 'https://isolated.example', token: 'isolated-never-export-token' }
      }
    );
    expect(completed.statusCode, completed.body).toBe(200);
    const listed = await get(optionsPath);
    expect(listed.statusCode, listed.body).toBe(200);
    const choices = appStoreCredentialOptionsSchema.parse(listed.json());
    expect(choices.options).toHaveLength(1);
    expect(choices.options[0]?.available).toBe(true);
    const issuePath = `/api/v1/app-store/items/${item.id}/credential-references`;
    const issued = await post(issuePath, {
      configurationKey: 'credential',
      externalAuthorizationId: choices.options[0]!.externalAuthorizationId
    });
    expect(issued.statusCode, issued.body).toBe(200);
    const ref = issued.json().secretRef;
    const selected = await get(`${optionsPath}&secretRef=${ref}`);
    expect(selected.json().selected).toMatchObject({
      secretRef: ref,
      available: true,
      label: 'https://isolated.example'
    });
    expect(selected.body + issued.body + listed.body).not.toContain('isolated-never-export-token');
    const detail = await get(`/api/v1/app-store/items/${item.id}`);
    expect(detail.json().installationHosts).toEqual(['desktop']);
    const plan = await post('/api/v1/app-store/plans', {
      itemId: item.id,
      versionId: detail.json().version.id,
      host: 'desktop',
      versionPolicy: 'fixed',
      configuration: [{ itemId: item.id, values: { credential: { secretRef: ref } } }]
    });
    expect(plan.statusCode, plan.body).toBe(200);
    const committed = await post(`/api/v1/app-store/plans/${plan.json().id}/commit`, {
      idempotencyKey: 'http-first-install'
    });
    expect(committed.statusCode, committed.body).toBe(200);
    const installationId = committed.json().installation.id;
    const owner = { kind: 'local-owner' as const, id: (await host.owners.current())!.ownerId };
    const httpHost = host.runtime.context.appStore.httpHost!;
    // Background preparation backs off to one second between polls, before doing any work.
    const preparationWait = { timeout: 5000 };
    await expect
      .poll(async () => {
        try {
          await httpHost.resolve(owner, installationId);
          return true;
        } catch {
          return false;
        }
      }, preparationWait)
      .toBe(true);
    const original = await httpHost.binding(owner, installationId);
    expect(original.credential.connectionId).toBe(choices.options[0]!.externalAuthorizationId);
    const actualOwner = (await host.owners.current())!;
    const db = host.runtime.context.sqliteDatabase;
    const ceiling = await SqliteAuthorityCeilingSource.open(db);
    const proof = await ceiling.ceiling({
      subject: { kind: 'local-owner', ownerId: actualOwner.ownerId },
      workspaceId: config.runtime.workspaceId
    });
    if (!proof.ok || !proof.facts.localOwnerAuthentication) throw new Error('owner proof missing');
    const principal = {
      tenantId: actualOwner.tenantId,
      workspaceId: config.runtime.workspaceId,
      subject: { kind: 'user' as const, id: actualOwner.userId },
      source: 'trusted-local' as const,
      delegatedBy: null,
      localOwnerAuthentication: proof.facts.localOwnerAuthentication
    };
    const consumer = new LocalHttpApplicationExecution({
      host: () => httpHost,
      core: new SqliteConnectionCoreStore(db),
      invocation: () => host!.runtime.context.connections.invocation,
      actorActive: async (actor) =>
        actor.localOwnerAuthentication?.ownerId === (await host!.owners.current())?.ownerId
    });
    const selection = {
      connectorId: 'http-request',
      connectionId: original.credential.connectionId,
      operations: ['get'],
      storeInstallationId: installationId
    };
    await db.query('UPDATE connections SET display_label=NULL WHERE id=?', [
      selection.connectionId
    ]);
    const tools = await consumer.resolve(principal, [selection]);
    const sealed = buildExecutionBinding({
      principal,
      agent: null,
      model: null,
      skills: [],
      tools,
      budget: { maxCalls: 1, maxAttemptsPerCall: 1, runDeadlineMs: 60_000 },
      targetRequirements: { networkPolicy: null, deploymentTarget: null, sandboxProvider: null },
      compilerVersion: 'execution-binding-compiler/v1'
    });
    expect(sealed.tools[0]?.connector).toMatchObject({
      accountLabel: 'HTTP 服务授权',
      storeBinding: original.binding,
      connectionId: selection.connectionId
    });
    await expect(
      consumer.resolve(principal, [{ ...selection, connectionId: newEntityId() }])
    ).rejects.toThrow();
    await db.query('UPDATE connections SET enabled_operations=? WHERE id=?', [
      JSON.stringify(['post']),
      selection.connectionId
    ]);
    await expect(consumer.resolve(principal, [selection])).rejects.toThrow();
    await db.query('UPDATE connections SET enabled_operations=? WHERE id=?', [
      JSON.stringify([]),
      selection.connectionId
    ]);
    await expect(
      httpHost.assertBinding(owner, original.binding, original.credential.connectionId)
    ).resolves.toEqual(original.credential);
    await expect(httpHost.assertBinding(owner, original.binding, newEntityId())).rejects.toThrow();
    const secondAttempt = await post('/api/v1/connections/attempts', {
      providerId: 'http-request',
      authMethod: 'secret-input',
      requestedScopes: ['http.request']
    });
    expect(secondAttempt.statusCode, secondAttempt.body).toBe(200);
    const secondCompleted = await post(
      `/api/v1/connections/attempts/${secondAttempt.json().attemptId}/continue`,
      {
        kind: 'secrets',
        values: { audience: 'https://replacement.example', token: 'replacement-never-export-token' }
      }
    );
    expect(secondCompleted.statusCode, secondCompleted.body).toBe(200);
    const replacement = appStoreCredentialOptionsSchema
      .parse((await get(optionsPath)).json())
      .options.find((entry) => entry.externalAuthorizationId !== selection.connectionId)!;
    const secondIssue = await post(issuePath, {
      configurationKey: 'credential',
      externalAuthorizationId: replacement.externalAuthorizationId
    });
    expect(secondIssue.statusCode, secondIssue.body).toBe(200);
    const secondRef = secondIssue.json().secretRef;
    // A new configuration revision does not rewrite an already accepted tool's original pin.
    const next = await post('/api/v1/app-store/plans', {
      itemId: item.id,
      versionId: detail.json().version.id,
      host: 'desktop',
      versionPolicy: 'follow-installed',
      configuration: [{ itemId: item.id, values: { credential: { secretRef: secondRef } } }]
    });
    expect(next.statusCode, next.body).toBe(200);
    const updated = await post(`/api/v1/app-store/plans/${next.json().id}/commit`, {
      idempotencyKey: 'http-update-policy'
    });
    expect(updated.statusCode, updated.body).toBe(200);
    expect(updated.json().installation.id).toBe(installationId);
    await expect
      .poll(async () => {
        try {
          return (await httpHost.binding(owner, installationId)).binding.revisionId;
        } catch {
          return original.binding.revisionId;
        }
      }, preparationWait)
      .not.toBe(original.binding.revisionId);
    const newBinding = await httpHost.binding(owner, installationId);
    expect(newBinding.credential).toMatchObject({
      secretRef: secondRef,
      connectionId: replacement.externalAuthorizationId
    });
    await expect(
      httpHost.assertBinding(owner, original.binding, original.credential.connectionId)
    ).resolves.toEqual(original.credential);
    expect(
      (
        await post(issuePath, {
          configurationKey: 'credential',
          externalAuthorizationId: choices.options[0]!.externalAuthorizationId,
          ownerId: newEntityId()
        })
      ).statusCode
    ).toBe(400);
    expect((await get(`${optionsPath}&ownerId=${newEntityId()}`)).statusCode).toBe(400);
    expect((await get(`${optionsPath}&secretRef=${newEntityId()}`)).statusCode).toBe(404);
    const foreign = await host.app.inject({
      method: 'POST',
      url: issuePath,
      headers: { ...headers, origin: 'https://other.example' },
      payload: {
        configurationKey: 'credential',
        externalAuthorizationId: choices.options[0]!.externalAuthorizationId
      }
    });
    expect(foreign.statusCode).toBe(403);
    expect(
      (await post(`/api/v1/app-store/credential-references/${ref}/revoke`, {})).statusCode
    ).toBe(200);
    expect((await get(`${optionsPath}&secretRef=${ref}`)).json().selected.available).toBe(false);
    await expect(
      httpHost.assertBinding(owner, original.binding, original.credential.connectionId)
    ).rejects.toThrow();
    await expect(
      httpHost.assertBinding(owner, newBinding.binding, replacement.externalAuthorizationId)
    ).resolves.toEqual(newBinding.credential);
  } finally {
    await host?.close();
    await rm(root, { recursive: true, force: true });
  }
});
