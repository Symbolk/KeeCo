import { randomBytes } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { configSchema } from '@keeco/config';
import { expect, it } from 'vitest';
import { startPersonalLocal } from '../apps/api/src/local-entry.js';

it('composes the four authoring plugins independently and keeps a disabled strategy disabled across code retention', async () => {
  const root = await mkdtemp(join(tmpdir(), 'keeco-authoring-composition-'));
  const key = randomBytes(32);
  let host: Awaited<ReturnType<typeof startPersonalLocal>> | undefined;
  try {
    const config = configSchema.parse({
      personal: { dataRoot: join(root, 'data') },
      artifacts: { directory: join(root, 'attachments') },
      identity: {
        mode: 'local-default',
        localOrigin: 'http://127.0.0.1',
        cookieName: 'local_authoring'
      },
      logging: { level: 'silent' }
    });
    host = await startPersonalLocal(config, {
      admissionRuns: true,
      userTerminalHome: root,
      hostKey: {
        id: 'test',
        state: async () => 'available',
        current: async () => ({ keyId: 'test', key }),
        historical: async () => null,
        close: async () => {}
      }
    });
    const boot = await host.owners.bootstrap({ ip: '127.0.0.1', userAgent: 'isolated' });
    const headers = {
      host: '127.0.0.1',
      origin: 'http://127.0.0.1',
      cookie: 'local_authoring=' + boot.token
    };
    const api = async (url: string, payload?: object, status = 200) => {
      const res = await host!.app.inject({
        method: payload ? 'POST' : 'GET',
        url,
        headers,
        ...(payload ? { payload } : {})
      });
      expect(res.statusCode, res.body).toBe(status);
      return res.json();
    };
    const { composition, context } = host.runtime;
    const inventory = async () =>
      (await api('/api/v1/session-plugins')).items as {
        packageKey: string;
        selection?: { operations: string[] };
      }[];
    const items = await inventory();
    for (const k of ['agent', 'skill'])
      for (const a of ['creator', 'optimizer']) {
        const key = k + '-' + a;
        const item = items.find((x) => x.packageKey === key);
        const prefix = k + (a === 'creator' ? '_creator_' : '_optimize_');
        expect(item?.selection?.operations.length, key).toBe(a === 'creator' ? 7 : 4);
        expect(item?.selection?.operations.every((id) => id.startsWith(prefix))).toBe(true);
        await api('/api/v1/session-plugins/compose', { plugins: [item!.selection] });
      }
    // Retaining another plugin's operation ID must not let it cross this package boundary.
    const source = items.find((row) => row.packageKey === 'agent-creator')!.selection!;
    await api(
      '/api/v1/session-plugins/compose',
      {
        plugins: [{ ...source, operations: ['skill_creator_catalog'] }]
      },
      422
    );
    const stale = items.find((x) => x.packageKey === 'skill-optimizer')!.selection!;
    await composition.setEnabled('keeco-skill-optimizer', false);
    // Listing commands waits for retention even when the warmup has not yet started.
    const commands = (await api('/api/v1/session-commands')).commands.map(
      (c: { command: string }) => c.command
    );
    expect(commands).not.toContain('/skill-optimize');
    expect(commands).toEqual(
      expect.arrayContaining(['/agent-creator', '/skill-creator', '/agent-optimize'])
    );
    expect(context.optimizationRegistry.registry.resolve('agent').pin.code).toBeDefined();
    await api('/api/v1/session-plugins/compose', { plugins: [stale] }, 422);
    await composition.setEnabled('keeco-skill-optimizer', true);
    expect(context.optimizationRegistry.registry.resolve('skill').pin.code).toBeDefined();
    await api('/api/v1/session-plugins/compose', { plugins: [stale] });
    const pin = context.creatorRegistry.registry.pins()['agent.create']!;
    expect(pin.code).toBeDefined();
    await composition.setEnabled('keeco-agent-creator', false);
    await expect(context.creatorRegistry.registry.ensure(pin)).rejects.toThrow();
    expect(context.creatorRegistry.registry.pins()['skill.create']).toBeDefined();
    await composition.setEnabled('keeco-agent-creator', true);
    expect(context.creatorRegistry.registry.pins()['agent.create']).toEqual(pin);
  } finally {
    try {
      await host?.close();
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  }
}, 90000);
