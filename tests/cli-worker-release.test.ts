import { describe, expect, it } from 'vitest';
import { releaseWorkerCompositions } from '../apps/cli/src/worker.js';

describe('CLI worker Cordis owner cleanup', () => {
  it('tries every owner and reports failed releases instead of silently completing shutdown', async () => {
    const attempted: string[] = [];
    const owner = (name: string, fail = false) => ({
      async dispose() {
        attempted.push(name);
        if (fail) throw new Error(`${name} still owns resources`);
      }
    });

    await expect(
      releaseWorkerCompositions({
        automationFibers: [owner('automation', true)],
        officeFibers: [owner('office-fiber')],
        officeCompositions: [owner('office-composition', true)],
        capabilityCompositions: [owner('capability')],
        composition: owner('worker')
      })
    ).rejects.toThrow('automation, office-compositions');
    expect(attempted).toEqual([
      'automation',
      'office-fiber',
      'office-composition',
      'capability',
      'worker'
    ]);
  });
});
