import { existsSync } from 'node:fs';
import { expect, it } from 'vitest';
import { agentContextPlugin } from '@keeco/agent-context';
import { Context } from '@keeco/cordis';
import { composeExecutionWorker } from '@keeco/execution-plane';
import { newEntityId } from '@keeco/ids';
import { accountWorld } from './helpers/account-world.js';

it.skipIf(!existsSync('.local/test-database.yaml'))(
  'fences input on an owner-mounted composer and retracts only the worker contributions',
  async () => {
    const cleanup: (() => Promise<unknown>)[] = [];
    try {
      const world = await accountWorld(cleanup, 'worker_composer');
      const host = new Context();
      cleanup.push(() => host.fiber.dispose());
      const provider = host.plugin(agentContextPlugin, {});
      await provider;
      const composer = provider.ctx.agentContext;
      const request = { runId: newEntityId(), transcript: [] };
      const openWorker = () =>
        composeExecutionWorker({
          context: host,
          pool: world.pool,
          config: { ...world.config, artifacts: null },
          providedCapabilities: { agentContext: composer }
        });
      const worker = await openWorker();
      cleanup.push(() => worker.close());
      const guards = await composer.validateInput(request);
      expect(guards.map((guard) => guard.id).sort()).toEqual([
        'keeco.core-memory-input',
        'keeco.memory-lineage',
        'keeco.office-history-input'
      ]);
      await expect(
        composer.validateInput({ ...request, sessionId: newEntityId() }, guards)
      ).rejects.toThrow('core_memory_input_context_mismatch');
      await worker.close();
      expect(composer.released).toBe(false);
      expect(await composer.validateInput(request)).toEqual([]);
      await expect(composer.validateInput(request, guards)).rejects.toThrow(
        'context_input_guard_unavailable'
      );

      // An owner's existing registration survives a partially assembled second worker.
      const collision = {
        id: 'keeco.office-history-input',
        version: 'owner',
        validate: async () => {}
      };
      const remove = composer.addInputGuard(collision);
      await expect(openWorker()).rejects.toThrow('context_input_guard_invalid');
      expect(await composer.validateInput(request)).toEqual([
        { id: collision.id, version: 'owner' }
      ]);
      remove();
      const restarted = await openWorker();
      cleanup.push(() => restarted.close());
      expect(await composer.validateInput(request, guards)).toEqual(guards);
    } finally {
      for (const release of cleanup.reverse()) await release();
    }
  },
  60000
);
