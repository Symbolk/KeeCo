import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { analyzeProject, compilePlugin, packageFiles } from '../compiler/compile-plugin.mjs';
import { sourceProject } from '../compiler/source-project.mjs';
import { compilePlaneWorkflow, recognizePlaneWorkflow } from '../compiler/plane-workflow.mjs';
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
        if (toolName === 'klein.inspect' && args.mode !== 'api' && !args.sourceRoots) {
          const match = await recognizePlaneWorkflow(source.root);
          if (match)
            return result({
              ...inspected,
              workflow: 'plane_handoff',
              siteVersion: match.spec.siteVersion,
              sourceFiles: Object.keys(match.spec.sourceFiles),
              operations: [
                'create project',
                'create associated work item',
                'create cycle',
                'human handback'
              ],
              compileArguments: { workflow: 'plane_handoff' },
              guidance:
                'Use the native workflow for project, work item and cycle creation. To scan other controls, specify sourceRoots.'
            });
        }
        if (toolName === 'klein.inspect' && !args.discover) return result(inspected);
        const toolchain = await ensureToolchain(
          configuration,
          signal,
          args.mode === 'web',
          args.workflow === 'plane_handoff'
        );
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
            sourceEvidence: discovery.sourceEvidence,
            coverage: discovery.coverage
          });
        }
        const id = await host.call('ids.allocate', {});
        const output = join(evidenceDirectory, 'compiled', id);

        const compiled =
          args.workflow === 'plane_handoff'
            ? await compilePlaneWorkflow({
                source: source.root,
                profile,
                output,
                signal,
                load: toolchain.load,
                validatePackage: (upload) => host.call('plugins.validate', upload)
              })
            : await compilePlugin({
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
        if (compiled.status === 'no_supported_operations') {
          return result({
            status: compiled.status,
            mode: compiled.mode,
            coverage: compiled.coverage,
            message:
              compiled.mode === 'api'
                ? '未生成插件：未提取到支持的同源 GET 接口。如果要使用网站页面，请用 mode=web 编译；如果需要 API，请检查源码范围和构建参数。'
                : '未生成插件：在所选源码中没有识别到具名的页面控件。请检查是否包含网页模板或前端源码。'
          });
        }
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
          next: args.mode === 'web' && !args.workflow ? 'klein.trial' : 'klein.install',
          writes: args.workflow === 'plane_handoff' ? 'native_plane_forms' : 'not_published'
        });
      }
      if (toolName === 'klein.install' || toolName === 'klein.trial') {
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
        if (receipt.id !== args.compiledPluginId || receipt.projectId !== source.projectId)
          throw Error('Compiled plugin receipt changed');
        const upload = {
          files: await packageFiles(join(evidenceDirectory, 'compiled', receipt.id))
        };
        if (toolName === 'klein.trial') {
          try {
            return result(
              await host.call('plugins.trial', {
                package: upload,
                compiledPluginId: receipt.id,
                projectId: source.projectId,
                expectedArtifactDigest: receipt.artifactDigest
              })
            );
          } catch (error) {
            if (error.message !== 'resource_busy') throw error;
            return result({
              compiledPluginId: receipt.id,
              artifactDigest: receipt.artifactDigest,
              resourceId: args.resourceId,
              operation: args.action,
              status: 'needs_input',
              reason: 'resource_busy',
              message:
                '标签仍在被控制。若你正在操作网页，请在会话中交还给智能体。交还后先用 web_inspect 核对页面，再继续试跑。'
            });
          }
        }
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
        if (installed.state === 'needs_input') return result(installed);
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
