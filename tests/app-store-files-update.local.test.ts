import type { InjectOptions } from 'fastify';
import { seedFixedFilesOne } from './helpers/files-fixed-owner.js';
import { randomBytes } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { configSchema } from '@keeco/config';
import { startPersonalLocal } from '../apps/api/src/local-entry.js';

it('keeps fixed files .1 until explicit CAS update and preserves stop intent and policy', async () => {
  const root = await mkdtemp(join(tmpdir(), 'keeco-files-update-')),
    key = randomBytes(32);
  const config = configSchema.parse({
    identity: {
      mode: 'local-default',
      localOrigin: 'http://127.0.0.1',
      cookieName: 'isolated_files_update'
    },
    personal: { dataRoot: join(root, 'data') },
    artifacts: { directory: join(root, 'attachments') },
    logging: { level: 'silent' }
  });
  const options = {
    admissionRuns: true,
    userTerminalHome: join(root, 'home'),
    hostKey: {
      id: 'isolated',
      state: async () => 'available' as const,
      current: async () => ({ keyId: 'isolated', key }),
      historical: async () => null,
      close: async () => {}
    }
  };
  await seedFixedFilesOne(config.personal!.dataRoot!, key);
  const host = await startPersonalLocal(config, options);
  try {
    const boot = await host.owners.bootstrap({ ip: '127.0.0.1', userAgent: 'isolated' }),
      owner = { kind: 'local-owner' as const, id: boot.owner.ownerId };
    const headers = {
      host: '127.0.0.1',
      origin: 'http://127.0.0.1',
      cookie: `isolated_files_update=${boot.token}`
    };
    const get = (url: string) => host.app.inject({ url, headers });
    const post = (url: string, payload: NonNullable<InjectOptions['payload']>) =>
      host.app.inject({ method: 'POST', url, headers, payload });
    const apps = host.runtime.context.appStore,
      files = apps.filesHost!;
    await expect.poll(async () => !!(await files.admitted())).toBe(true);
    const old = (await apps.catalog.findSource(
      owner,
      'keeco.native-descriptions',
      'files',
      '2026.11.01.1'
    ))!;
    const latest = (await apps.catalog.findSource(
      owner,
      'keeco.native-descriptions',
      'files',
      '2026.11.01.2'
    ))!;
    await expect
      .poll(async () => (await files.admitted())?.plan.versionId)
      .toBe(old.source!.versionId);
    const base = `/api/v1/app-store/items/${old.item.id}/permissions`;
    expect((await get('/api/v1/files')).statusCode).toBe(200);
    expect((await post(`${base}/recover`, {})).statusCode).toBe(200);
    expect((await files.admitted())?.plan.versionId).toBe(old.source!.versionId);
    const before = (await files.admitted())!.installation;
    const planResponse = await post(`${base}/update-plan`, {
      versionId: latest.source!.versionId,
      expectedRevision: before.controlRevision
    });
    expect(planResponse.statusCode, planResponse.body).toBe(200);
    await apps.installations.control(owner, before.id, {
      action: 'disable',
      expectedRevision: before.controlRevision,
      idempotencyKey: 'stop-between-plan-commit'
    });
    await files.tick();
    expect(
      (
        await post(`${base}/update`, {
          planId: planResponse.json().id,
          idempotencyKey: 'stale-update'
        })
      ).statusCode
    ).toBe(409);
    const stopped = (await apps.installations.get(owner, before.id))!;
    expect(stopped.desiredState).toBe('disabled');
    expect(
      (
        await post(`${base}/update-plan`, {
          versionId: latest.source!.versionId,
          expectedRevision: stopped.controlRevision
        })
      ).statusCode
    ).toBe(409);
    expect((await post(`${base}/recover`, {})).statusCode).toBe(200);
    await expect
      .poll(async () => (await files.admitted())?.plan.versionId)
      .toBe(old.source!.versionId);
    const current = (await files.admitted())!.installation;
    expect(
      (
        await post(`${base}/update-plan`, {
          versionId: latest.source!.versionId,
          expectedRevision: before.controlRevision
        })
      ).statusCode
    ).toBe(409);
    const permissions = (await get(base)).json();
    const manage = permissions.capabilities.find(
      (row: { id: string }) => row.id === 'files.manage'
    );
    expect(
      (
        await post(`${base}/mode`, {
          capability: 'files.manage',
          mode: 'deny',
          revision: manage.settingsRevision,
          definitionDigest: manage.definitionDigest
        })
      ).statusCode
    ).toBe(200);
    const plan = await post(`${base}/update-plan`, {
      versionId: latest.source!.versionId,
      expectedRevision: current.controlRevision
    });
    expect(plan.statusCode, plan.body).toBe(200);
    const payload = { planId: plan.json().id, idempotencyKey: 'explicit-files-update' };
    const first = await post(`${base}/update`, payload);
    expect(first.statusCode, first.body).toBe(200);
    expect((await post(`${base}/update`, payload)).json()).toEqual(first.json());
    await expect
      .poll(async () => (await files.admitted())?.plan.versionId)
      .toBe(latest.source!.versionId);
    expect((await get('/api/v1/files')).json().access.manage).toBe(false);
    const after = (await files.admitted())!.installation;
    await apps.installations.control(owner, after.id, {
      action: 'disable',
      expectedRevision: after.controlRevision,
      idempotencyKey: 'stop-updated'
    });
    await files.tick();
    expect((await post(`${base}/update`, payload)).statusCode).toBe(200);
    expect((await apps.installations.get(owner, after.id))?.desiredState).toBe('disabled');
  } finally {
    await host.close();
    await rm(root, { recursive: true, force: true });
  }
}, 60000);
