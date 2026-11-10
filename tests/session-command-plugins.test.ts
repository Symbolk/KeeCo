import { Context, type Plugin } from '@keeco/cordis';
import { describe, expect, it, vi } from 'vitest';
import {
  createSessionCommands,
  mountSessionCommands,
  SessionCommandRegistry
} from '@keeco/plugins/builtin/session-commands';
import { compactCommandPlugin } from '@keeco/plugins/builtin/command-compact';

declare module '@keeco/cordis' {
  interface Events {
    'command/probe'(): void;
  }
}

describe('Cordis session command contributions', () => {
  it('keeps installations on one root with independent registries, handlers and teardown', async () => {
    const root = new Context();
    const mount = (value: string) =>
      mountSessionCommands(root, { compact: async () => value }, [compactCommandPlugin]);
    const a = await mount('first');
    const b = await mount('second');
    const input = {
      tenantId: 'tenant',
      userId: 'user',
      sessionId: 'session',
      modelId: 'model',
      signal: new AbortController().signal
    };
    try {
      for (const install of [a, b]) {
        const command = install.fibers.get(compactCommandPlugin.name!)!;
        expect(command.ctx.root.fiber).toBe(root.fiber);
        expect(command.ctx.get('sessionCommands')?.registry).toBe(install.registry);
      }
      expect(root.get('sessionCommands')).toBeUndefined();
      await expect(b.registry.execute('compact', input)).resolves.toBe('second');
      await expect(a.registry.execute('compact', input)).resolves.toBe('first');
      await a.dispose();
      expect(a.registry.list()).toEqual([]);
      expect(() => a.registry.execute('compact', input)).toThrow('session_command_unavailable');
      await expect(b.registry.execute('compact', input)).resolves.toBe('second');
    } finally {
      await root.fiber.dispose();
    }
    expect(b.registry.list()).toEqual([]);
  });

  it('contains the events and services of additional command modules within their installation', async () => {
    const host = new Context();
    host.provide('hostSecret', true);
    const instances: Context[] = [];
    const deliveries: number[] = [];
    const extension: Plugin.Object = {
      // A matching display name never selects the native shared-root path.
      name: compactCommandPlugin.name!,
      apply(ctx) {
        const index = instances.push(ctx) - 1;
        expect(ctx.root.get('hostSecret')).toBeUndefined();
        ctx.provide('commandState', index);
        ctx.on(
          'command/probe',
          () => {
            deliveries.push(index);
          },
          { global: true }
        );
      }
    };
    try {
      const a = await mountSessionCommands(host, {}, [extension]);
      await mountSessionCommands(host, {}, [extension]);
      const [first, second] = instances;
      host.emit('command/probe');
      first!.emit('command/probe');
      second!.emit('command/probe');
      expect(deliveries).toEqual([0, 1]);
      await a.dispose();
      first!.emit('command/probe');
      second!.emit('command/probe');
      expect(deliveries).toEqual([0, 1, 1]);
      expect(first!.root.get('commandState')).toBeUndefined();
      expect(second!.root.get('commandState')).toBe(1);
    } finally {
      await host.fiber.dispose();
    }
  });

  it('mounts six independent commands and removes a command and its handler on disposal', async () => {
    const compact = vi.fn(async () => ({ status: 'compacted', throughSeq: 7 }));
    const host = await createSessionCommands({ compact });
    try {
      expect(host.registry.list().map((command) => command.command)).toEqual([
        '/ask',
        '/plan',
        '/execute',
        '/goal',
        '/compact',
        '/permission'
      ]);
      expect(new Set(host.registry.list().map((command) => command.plugin)).size).toBe(6);
      const input = {
        tenantId: 'tenant',
        userId: 'owner',
        sessionId: 'session',
        modelId: 'selected',
        signal: new AbortController().signal
      };
      await expect(host.registry.execute('compact', input)).resolves.toEqual({
        status: 'compacted',
        throughSeq: 7
      });
      expect(compact).toHaveBeenCalledWith(input);
      await host.fibers.get(compactCommandPlugin.name!)!.dispose();
      expect(host.registry.has('compact')).toBe(false);
      expect(host.registry.has('permission')).toBe(true);
      expect(() => host.registry.execute('compact', input)).toThrow('session_command_unavailable');
      expect(compact).toHaveBeenCalledOnce();
    } finally {
      await host.dispose();
    }
    expect(host.registry.list()).toEqual([]);
  });

  it('refuses duplicate names and preserves the original registration', async () => {
    const host = await createSessionCommands();
    try {
      const registry = new SessionCommandRegistry();
      const original = host.registry.list()[0]!;
      const unregister = registry.register(original);
      expect(() => registry.register({ ...original, id: 'conflict' })).toThrow(
        'session_command_conflict'
      );
      expect(registry.list()).toEqual([original]);
      unregister();
      expect(registry.list()).toEqual([]);
    } finally {
      await host.dispose();
    }
  });
});
