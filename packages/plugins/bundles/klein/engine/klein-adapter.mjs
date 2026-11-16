import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { analyzeProject, compilePlugin, packageFiles } from '../compiler/compile-plugin.mjs';
import { sourceProject } from '../compiler/source-project.mjs';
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
        const profile = await sourceProject(source.root, args);
        const sourceRoots = args.sourceRoots ?? ['.'];
        const options = {
          sourceRoots,
          mode: args.mode,
          defines: args.defines,
          moduleBindings: args.moduleBindings,
          paths: args.paths
        };
        const inspected = {
          projectId: source.projectId,
          name: profile.key,
          sourceRoots,
          status: 'source_accessible',
          next: 'klein.compile'
        };
        if (toolName === 'klein.inspect' && !args.discover) return result(inspected);
        const toolchain = await ensureToolchain(configuration, signal, args.mode === 'web');
        if (toolName === 'klein.inspect') {
          const discovery = await analyzeProject({
            source: source.root,
            compiler: toolchain.compilerRoot,
            python: toolchain.python,
            path: configuration.path,
            options,
            signal
          });
          return result({
            ...inspected,
            ...(discovery.pages !== undefined
              ? { pages: discovery.pages }
              : { paths: discovery.paths, buildSettings: discovery.buildSettings }),
            coverage: discovery.coverage
          });
        }
        const id = await host.call('ids.allocate', {});
        const output = join(evidenceDirectory, 'compiled', id);

        const compiled = await compilePlugin({
          source: source.root,
          compiler: toolchain.compilerRoot,
          python: toolchain.python,
          path: configuration.path,
          profile,
          options,
          runtime: await toolchain.loadRuntime(),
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
            pluginName: profile.name,
            artifactDigest: compiled.artifactDigest,
            sourceHashes: compiled.sourceHashes,
            tools: compiled.tools
          }),
          { mode: 0o600 }
        );
        return result({
          compiledPluginId: id,
          pluginDirectory: output,
          packageKey: compiled.packageKey,
          pluginName: profile.name,
          version: profile.version,
          artifactDigest: compiled.artifactDigest,
          tools: compiled.tools,
          features: compiled.features,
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
              ? 'Mention the installed plugin in a new session with a signed-in website tab.'
              : 'Open the plugin installation to review its state.'
        });
      }
      throw Error('Unknown Klein tool');
    }
  };
}
