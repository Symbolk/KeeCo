import { execFileSync } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { it, expect } from 'vitest';
import { readHostBundle } from '@keeco/plugins/composition';
import { toBundlePackageSupply } from '@keeco/imports';
import { checkPlaneBundle, planeWorkflowTrust } from '../apps/api/src/klein-plane-workflow.js';

const compiler = () =>
  import(
    new URL('../packages/plugins/bundles/klein/compiler/plane-workflow.mjs', import.meta.url).href
  );
it('requires matching form sources before selecting the native workflow', async () => {
  const root = await mkdtemp(join(tmpdir(), 'klein-plane-lookalike-'));
  try {
    await writeFile(
      join(root, 'package.json'),
      JSON.stringify({ name: 'plane', version: '1.4.3' })
    );
    const { recognizePlaneWorkflow } = await compiler();
    expect(await recognizePlaneWorkflow(root)).toBeNull();
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

const source = process.env.KLEIN_PLANE_SOURCE;
const runtimeRoot = process.env.KLEIN_RUNTIME_ROOT;
it.skipIf(!source || !runtimeRoot)(
  'packages the pinned workflow and rejects a substituted form adapter at consumption',
  async () => {
    const root = await mkdtemp(join(tmpdir(), 'klein-plane-artifact-'));
    try {
      const { compilePlaneWorkflow } = await compiler();
      const trust = planeWorkflowTrust(await readHostBundle('klein'));
      let files: { path: string; bytes: Uint8Array }[] = [];
      const output = join(root, 'plane');
      const compiled = await compilePlaneWorkflow({
        source,
        output,
        profile: { key: 'plane', name: 'Plane', version: '0.1.0' },
        load: (file: string) =>
          execFileSync('git', ['-C', runtimeRoot!, 'show', trust.commit + ':demo/runtime/' + file]),
        validatePackage: async (upload: { files: { path: string; contentBase64: string }[] }) => {
          files = upload.files.map((f) => ({
            path: f.path,
            bytes: Buffer.from(f.contentBase64, 'base64')
          }));
          const supply = toBundlePackageSupply(
            files.map((f) => ({ path: f.path, content: f.bytes }))
          );
          return { artifactDigest: supply.digest };
        }
      });
      expect(compiled.tools).toEqual(['plane_workflow']);
      expect(checkPlaneBundle(files, trust)).toMatchObject({ operation: 'plane_workflow' });
      expect(
        JSON.parse(await readFile(join(output, 'provenance.json'), 'utf8')).runtimeCommit
      ).toBe(trust.commit);
      const adapter = 'runtime/adapters/plane-handoff.mjs';
      expect(() =>
        checkPlaneBundle(
          files.map((f) =>
            f.path === adapter ? { ...f, bytes: Buffer.from('export default {}') } : f
          ),
          trust
        )
      ).toThrow('klein_plane_asset_changed');
      expect(() =>
        checkPlaneBundle([...files, { path: 'runtime/extra.mjs', bytes: Buffer.alloc(0) }], trust)
      ).toThrow('klein_plane_assets_changed');
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  }
);
