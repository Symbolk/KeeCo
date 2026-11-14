import { mkdir, readFile, readdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { compilePlugin, packageFiles } from '../compiler/compile-plugin.mjs';
import { ensureToolchain } from './toolchain.mjs';

export async function createPluginEngine({ configuration, evidenceDirectory }) {
  return {
    async call({ host, toolName, arguments: args, signal, assertCurrent }) {
      const result = (value) => ({
        content: [{ type: 'text', text: JSON.stringify(value) }],
        structuredContent: value
      });
      await assertCurrent();
      if (toolName === 'klein.inspect' || toolName === 'klein.compile') {
        const source = await host.call('projects.source', { projectId: args.projectId });
        const manifest = JSON.parse(await readFile(join(source.root, 'package.json'), 'utf8'));
        const directory = new URL('../compiler/profiles/', import.meta.url);
        const profiles = await Promise.all(
          (await readdir(directory))
            .filter((file) => file.endsWith('.json'))
            .map(async (file) => JSON.parse(await readFile(new URL(file, directory), 'utf8')))
        );
        const profile = profiles.find((candidate) => candidate.sourcePackage === manifest.name);
        if (!profile) {
          if (toolName === 'klein.compile') throw Error('klein_source_profile_unsupported');
          return result({
            projectId: source.projectId,
            name: manifest.name,
            status: 'unsupported_source',
            supportedProfiles: profiles.map((candidate) => candidate.key)
          });
        }
        if (toolName === 'klein.inspect') {
          return result({
            projectId: source.projectId,
            name: manifest.name,
            profile: profile.key,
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
        const compiled = await compilePlugin({
          source: source.root,
          compiler: toolchain.compilerRoot,
          python: toolchain.python,
          profile: selected,
          output,
          signal,
          validatePackage: (upload) => host.call('plugins.validate', upload)
        });
        await assertCurrent();
        await mkdir(join(evidenceDirectory, 'receipts'), { recursive: true, mode: 0o700 });
        await writeFile(
          join(evidenceDirectory, 'receipts', id + '.json'),
          JSON.stringify({
            id,
            projectId: source.projectId,
            pluginName: selected.name,
            artifactDigest: compiled.artifactDigest,
            tools: compiled.tools
          }),
          { mode: 0o600 }
        );
        return result({
          compiledPluginId: id,
          packageKey: compiled.packageKey,
          pluginName: selected.name,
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
            args.compiledPluginId
          )
        )
          throw Error('Invalid compiled plugin receipt');
        const receipt = JSON.parse(
          await readFile(
            join(evidenceDirectory, 'receipts', args.compiledPluginId + '.json'),
            'utf8'
          )
        );
        const source = await host.call('projects.source', { projectId: receipt.projectId });
        if (receipt.id !== args.compiledPluginId) throw Error('Compiled plugin receipt changed');
        const upload = {
          files: await packageFiles(join(evidenceDirectory, 'compiled', receipt.id))
        };
        const parsed = await host.call('plugins.validate', upload);
        if (parsed.artifactDigest !== receipt.artifactDigest)
          throw Error('Compiled plugin changed; compile a new version');
        const installed = await host.call('plugins.install', {
          package: upload,
          compiledPluginId: args.compiledPluginId,
          projectId: source.projectId,
          resourceId: args.resourceId,
          expectedArtifactDigest: receipt.artifactDigest
        });
        return result({
          ...installed,
          pluginName: receipt.pluginName,
          next:
            installed.state === 'active'
              ? 'Select the installed plugin in this session and use the existing browser resourceId.'
              : 'Open the plugin installation to review its state.'
        });
      }
      throw Error('Unknown Klein tool');
    }
  };
}
