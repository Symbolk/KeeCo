import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { ArtifactService, InMemoryArtifactMetaStore, InMemoryBlobStore } from '@keeco/artifacts';
import { newEntityId } from '@keeco/ids';
import { OptimizationRegistry, optimizationDigest } from '@keeco/optimization-runtime';
import { skillOptimizerContribution } from '@keeco/skill-optimizer';
import { OptimizationCodeArchive } from '../packages/execution-plane/src/optimization-code.js';
it('recovers exact archived optimizer after installation changes and still honors removal', async () => {
  const root = await mkdtemp(join(tmpdir(), 'keeco-optimizer-code-'));
  try {
    const dir = join(root, 'packages/plugins/src/modules/authoring/skill-optimizer');
    await mkdir(join(dir, 'dist'), { recursive: true });
    await writeFile(
      join(dir, 'package.json'),
      JSON.stringify({
        name: '@keeco/skill-optimizer',
        version: '0.1.0',
        type: 'module',
        exports: { '.': { import: './dist/index.js' } }
      })
    );
    // Discovery walks installed workspace manifests before their builtin units.
    await writeFile(
      join(root, 'packages/plugins/package.json'),
      JSON.stringify({ name: '@keeco/plugins', version: '0.1.0' })
    );
    const metadata = skillOptimizerContribution();
    const code = (marker: string) =>
      `export function skillOptimizerContribution(){return {...${JSON.stringify(metadata)},async propose(){return {instruction:${JSON.stringify(marker)},hypothesis:'fixture'};}};}`;
    await writeFile(join(dir, 'dist/index.js'), code('old'));
    const artifacts = new ArtifactService(new InMemoryArtifactMetaStore(), new InMemoryBlobStore());
    const options = {
      root,
      artifacts,
      tenantId: newEntityId(),
      createdBy: newEntityId(),
      directory: join(root, 'retained')
    };
    const archive = new OptimizationCodeArchive(options),
      old = await archive.retain(metadata);
    await writeFile(join(dir, 'dist/index.js'), code('new'));
    const current = await archive.retain(metadata);
    expect(current.pin.digest).not.toBe(old.pin.digest);
    const restarted = new OptimizationCodeArchive(options),
      registry = new OptimizationRegistry();
    const dispose = registry.register(current);
    registry.setRecovery(async (pin) => (await restarted.load(pin)).contribution);
    const restored = await registry.ensure('skill', old.pin);
    expect(
      await restored.propose(
        { instruction: 'base', development: [], failures: [], iteration: 0 },
        async () => ''
      )
    ).toEqual({ instruction: 'old', hypothesis: 'fixture' });
    await expect(
      restarted.load({ ...old.pin, digest: optimizationDigest('tampered') })
    ).rejects.toThrow('digest_mismatch');
    dispose();
    await expect(registry.ensure('skill', old.pin)).rejects.toThrow('disabled');
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
