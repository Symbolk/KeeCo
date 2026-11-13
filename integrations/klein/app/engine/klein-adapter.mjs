import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { compileApplication, packageFiles } from '../compiler/compile-app.mjs';
import { ensureToolchain } from './toolchain.mjs';

export async function createApplicationEngine({ configuration, evidenceDirectory }) {
  return {
    async call({ host, toolName, arguments: args, signal, assertCurrent }) {
      const result = (value) => ({
        content: [{ type: 'text', text: JSON.stringify(value) }],
        structuredContent: value
      });
      await assertCurrent();
      if (toolName === 'klein.inspect' || toolName === 'klein.compile') {
        const source = await host.call('projects.source', { projectId: args.projectId });
        const profile = JSON.parse(
          await readFile(new URL('../compiler/profiles/plane.json', import.meta.url), 'utf8')
        );
        if (toolName === 'klein.inspect') {
          const manifest = JSON.parse(await readFile(join(source.root, 'package.json'), 'utf8'));
          return result({
            projectId: source.projectId,
            name: manifest.name,
            profile: 'plane',
            sourceRoots: profile.sourceRoots,
            expectedExports: profile.exports,
            status: 'source_accessible',
            next: 'klein.compile'
          });
        }
        const toolchain = await ensureToolchain(configuration, signal);
        const id = await host.call('ids.allocate', {});
        const output = join(evidenceDirectory, 'compiled', id);
        const selected = { ...profile, version: args.version ?? profile.version };
        const compiled = await compileApplication({
          source: source.root,
          compiler: toolchain.compilerRoot,
          runtime: toolchain.runtimeRoot,
          python: toolchain.python,
          profile: selected,
          output,
          signal,
          validatePackage: (upload) => host.call('applications.validate', upload)
        });
        await assertCurrent();
        await mkdir(join(evidenceDirectory, 'receipts'), { recursive: true, mode: 0o700 });
        await writeFile(
          join(evidenceDirectory, 'receipts', id + '.json'),
          JSON.stringify({
            id,
            projectId: source.projectId,
            output,
            artifactDigest: compiled.artifactDigest,
            toolchain,
            tools: compiled.tools
          }),
          { mode: 0o600 }
        );
        return result({
          compiledAppId: id,
          appName: selected.name,
          version: selected.version,
          artifactDigest: compiled.artifactDigest,
          tools: compiled.tools,
          coverage: compiled.coverage,
          next: 'klein.install',
          writes: 'not_published'
        });
      }
      if (toolName === 'klein.install') {
        if (
          !/^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(
            args.compiledAppId
          )
        )
          throw Error('Invalid compiled App receipt');
        const receipt = JSON.parse(
          await readFile(join(evidenceDirectory, 'receipts', args.compiledAppId + '.json'), 'utf8')
        );
        const source = await host.call('projects.source', { projectId: receipt.projectId });
        const upload = { files: await packageFiles(receipt.output) };
        const parsed = await host.call('applications.validate', upload);
        if (parsed.artifactDigest !== receipt.artifactDigest)
          throw Error('Compiled App changed; compile a new version');
        const installed = await host.call('applications.install', {
          package: upload,
          projectId: source.projectId,
          resourceId: args.resourceId,
          expectedArtifactDigest: receipt.artifactDigest,
          toolchain: receipt.toolchain
        });
        return result({
          ...installed,
          appName: 'Plane',
          next: 'Select Plane in this session and use the existing browser resourceId.'
        });
      }
      throw Error('Unknown Klein tool');
    }
  };
}
