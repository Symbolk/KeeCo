import { describe, expect, it, vi } from 'vitest';
import {
  createSessionCommands,
  SessionCommandRegistry
} from '@keeco/plugins/builtin/session-commands';
import { compactCommandPlugin } from '@keeco/plugins/builtin/command-compact';

describe('Cordis session command contributions', () => {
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
