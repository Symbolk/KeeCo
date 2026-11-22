import { mkdir, readFile, writeFile, lstat, realpath } from 'node:fs/promises';
import { join, dirname } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { createHash } from 'node:crypto';
import type { Plugin } from '@keeco/cordis';
import type { StandardResourceContext } from '@keeco/plugin-platform';
import { z } from 'zod';
import type {
  GeneratedPluginBrowser,
  GeneratedPluginEngine
} from '../../../composition/generated-plugin-contracts.js';
const hash = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex');
type BundleFile = { path: string; bytes: Uint8Array };
const manifestSchema = z
  .object({
    id: z.string().regex(/^[a-z][a-z0-9-]*$/),
    version: z.string(),
    site: z.object({ baseUrl: z.url() }).passthrough(),
    operations: z.array(
      z.object({ id: z.string(), effect: z.enum(['read', 'write', 'unknown']) }).passthrough()
    )
  })
  .passthrough();
type Manifest = z.infer<typeof manifestSchema>;
interface Tool {
  name: string;
  annotations: { readOnlyHint: boolean };
}
/** Restores previously generated business plugins using the trusted worker shipped with KeeCo. */
export class AppWeaveHost {
  private runtime?: {
    entryDigest: string;
    runtimeTools(manifest: Manifest): Tool[];
    generatedLayout(manifest: Manifest, tools: Tool[]): Record<string, unknown>;
    createPluginEngine(input: {
      configuration: { skillRoot: string };
      evidenceDirectory: string;
    }): Promise<GeneratedPluginEngine>;
  };
  constructor(
    private readonly options: {
      directory: string;
      evidenceDirectory: string;
      browser: GeneratedPluginBrowser;
    }
  ) {}

  private async loadRuntime() {
    if (this.runtime) return this.runtime;
    const entry = import.meta.resolve('@keeco/plugins/appweave-runtime/plugin.mjs');
    const [template, contract, adapter] = await Promise.all([
      readFile(new URL(entry)),
      import(new URL('./contract.mjs', entry).href),
      import(new URL('./host-adapter.mjs', entry).href)
    ]);
    return (this.runtime = {
      entryDigest: hash(template),
      runtimeTools: contract.runtimeTools,
      generatedLayout: contract.generatedLayout,
      createPluginEngine: adapter.createPluginEngine
    });
  }

  private verify(files: readonly BundleFile[]) {
    if (!this.runtime) throw Error('appweave_runtime_unavailable');
    const content = (path: string) => {
      const file = files.find((file) => file.path === path);
      if (!file) throw Error('appweave_asset_missing');
      return file.bytes;
    };
    const json = (path: string) =>
      JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(content(path)));
    const id = z
      .string()
      .regex(/^[a-z][a-z0-9-]*$/)
      .parse(json('contracts/operations.json').id);
    const prefix = 'skills/' + id + '/';
    const manifest = manifestSchema.parse(json(prefix + 'skill.json'));
    const declared = json('contracts/operations.json').tools;
    let tools: Tool[];
    try {
      tools = this.runtime.runtimeTools(manifest);
    } catch (error) {
      if (!Array.isArray(declared) || declared.length) throw error;
      // Export preserves the guide and source even when the executable schema needs adaptation.
      tools = [];
    }
    const layout = this.runtime.generatedLayout(manifest, tools);
    if (
      id !== manifest.id ||
      hash(content('index.mjs')) !== this.runtime.entryDigest ||
      Object.entries(layout).some(([path, value]) => !isDeepStrictEqual(json(path), value))
    )
      throw Error('appweave_runtime_not_trusted');
    for (const file of files) {
      if (
        !file.path.startsWith(prefix) &&
        !Object.hasOwn(layout, file.path) &&
        !['index.mjs', 'provenance.json', 'THIRD_PARTY_LICENSES/AppWeave.txt'].includes(file.path)
      )
        throw Error('appweave_unexpected_asset');
    }
    if (tools.length) content(prefix + 'src/index.ts');
    content(prefix + 'SKILL.md');
    return { manifest, tools };
  }

  /** A restored installation gets the same immutable files and the same receipt directory. */
  async services(
    context: StandardResourceContext,
    publicationId: string,
    files: readonly BundleFile[]
  ): Promise<Plugin[]> {
    const pkg = files.find((file) => file.path === 'package.json');
    if (!pkg || JSON.parse(new TextDecoder().decode(pkg.bytes)).keeco?.generatedBy !== 'AppWeave')
      return [];
    const adapter = await this.loadRuntime();
    const { manifest, tools } = this.verify(files);
    if (!tools.length) return [];
    const directory = await this.materializeFiles(context.revisionDigest, files);
    const browser = this.options.browser;
    const evidenceDirectory = join(this.options.evidenceDirectory, context.installationId);
    return [
      {
        name: 'appweave-isolated-operations',
        provide: ['appweaveRuntime'],
        async apply(ctx) {
          const engine = await adapter.createPluginEngine({
            configuration: { skillRoot: join(directory, 'skills', manifest.id) },
            evidenceDirectory
          });
          ctx.effect(() => () => engine.dispose?.());
          ctx.provide('appweaveRuntime', {
            run: () =>
              browser.withAdmittedPage(
                context,
                publicationId,
                (name) => tools.some((tool) => tool.name === name && tool.annotations.readOnlyHint),
                async (call, page, assertCurrent) => {
                  if (!tools.some((tool) => tool.name === call.toolName))
                    throw Error('appweave_unknown_operation');
                  const value = (await engine.call({
                    page,
                    assertCurrent,
                    toolName: call.toolName,
                    arguments: call.arguments,
                    invocationId: call.invocation.callId,
                    runId: call.invocation.runId,
                    signal: call.signal
                  })) as { structuredContent: { result: unknown } };
                  return value.structuredContent.result;
                }
              )
          });
        }
      }
    ];
  }

  private async materializeFiles(
    digest: string,
    files: readonly { path: string; bytes: Uint8Array }[]
  ) {
    const directory = join(this.options.directory, 'packages', digest.slice(7));
    await mkdir(directory, { recursive: true, mode: 0o700 });
    if (
      (await realpath(directory)) !==
      join(await realpath(this.options.directory), 'packages', digest.slice(7))
    )
      throw Error('appweave_package_directory_changed');
    for (const file of files) {
      const location = join(directory, file.path);
      await mkdir(dirname(location), { recursive: true, mode: 0o700 });
      if (
        (await realpath(dirname(location))) !== join(await realpath(directory), dirname(file.path))
      )
        throw Error('appweave_package_directory_changed');
      try {
        const info = await lstat(location);
        if (
          !info.isFile() ||
          info.isSymbolicLink() ||
          hash(await readFile(location)) !== hash(file.bytes)
        )
          throw Error('appweave_package_materialization_changed');
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
        await writeFile(location, file.bytes, { flag: 'wx', mode: 0o600 });
      }
    }
    return directory;
  }
}
