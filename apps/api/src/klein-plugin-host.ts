import { webOperations, webPageCatalog } from './klein-web-mcp.js';
import { mkdir, readFile, writeFile, lstat, realpath } from 'node:fs/promises';
import { join, dirname, delimiter } from 'node:path';
import { userInfo } from 'node:os';
import { pathToFileURL } from 'node:url';
import { createHash } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { z } from 'zod';
import { toBundlePackageSupply } from '@keeco/imports';
import type { HostBundle } from '@keeco/plugins/composition';
import type { StandardActor, StandardPluginService } from '@keeco/plugin-platform';
import { browserReadCatalog, type PluginBrowserHost } from './plugin-browser-host.js';
import { installGeneratedBundle } from './generated-bundle.js';
import { decodePluginFiles, pluginFilesSchema } from './plugin-upload.js';

const hash = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex');
const uploadSchema = z.strictObject({ files: pluginFilesSchema });
export interface KleinToolchain {
  compilerRoot: string;
  runtimeRoot?: string;
  webCompilerRoot?: string;
  python?: string;
}

const templates = {
  'index.mjs': 'compiler/engine/plugin.mjs',
  'skills/use-compiled-plugin/SKILL.md': 'compiler/engine/SKILL.md'
};

/** Generated code uses the standard Bundle owner. Only the desktop binding is host-local. */
export class KleinPluginHost {
  private producerFiles = new Map<string, string>();
  private readonly templateHashes = new Map<string, string>();

  private webTrust?: {
    compiler: string;
    runtime: string;
    patch: string;
    templates: Map<string, string>;
  };
  private upstream?: { compiler: string; runtime: string; patch: string };
  private layout?: (
    profile: Record<string, unknown>,
    web?: boolean,
    catalog?: unknown
  ) => Record<string, unknown>;
  readonly toolchain: KleinToolchain;
  constructor(
    private readonly options: {
      browser: PluginBrowserHost;
      service(): StandardPluginService;
      directory: string;
      toolchain?: KleinToolchain;
    }
  ) {
    this.toolchain = options.toolchain ?? {
      compilerRoot: join(options.directory, 'toolchain/compiler')
    };
  }
  async initialize(bundle: HostBundle) {
    const files = bundle.supply.files.map((file) => ({ path: file.path, bytes: file.content }));
    const directory = await this.materializeFiles(bundle.supply.digest, files);
    this.producerFiles = new Map(
      files.map((file) => [join(directory, file.path), hash(file.bytes)])
    );
    for (const [path, source] of Object.entries(templates)) {
      const digest = this.producerFiles.get(join(directory, source));
      if (!digest) throw Error('klein_runtime_template_missing');
      this.templateHashes.set(path, digest);
    }
    const lock = JSON.parse(await readFile(join(directory, 'compiler/upstream.lock.json'), 'utf8'));
    this.upstream = {
      compiler: lock.compiler.commit,
      runtime: lock.runtime.commit,
      patch: this.producerFiles.get(
        join(directory, 'compiler/patches/compiler-service-classes.patch')
      )!
    };
    this.templateHashes.set('runtime/catalog-executor.mjs', lock.runtime.sha256);
    this.webTrust = {
      compiler: lock.webCompiler.commit,
      runtime: lock.runtime.commit,
      patch: this.producerFiles.get(join(directory, 'compiler/patches', lock.webCompiler.patch))!,
      templates: new Map([
        ['runtime/ui-graph.mjs', lock.webRuntime.sha256],
        ['index.mjs', this.producerFiles.get(join(directory, 'compiler/engine/web-plugin.mjs'))!],
        [
          'skills/use-compiled-plugin/SKILL.md',
          this.producerFiles.get(join(directory, 'compiler/engine/WEB-SKILL.md'))!
        ]
      ])
    };
    this.layout = (
      await import(pathToFileURL(join(directory, 'compiler/bundle-layout.mjs')).href)
    ).bundleLayout;
    // A desktop-launched backend may have a minimal PATH even when its own Node has npm.
    const path = [
      dirname(process.execPath),
      process.env.PATH,
      join(userInfo().homedir, '.local', 'bin'),
      ...(process.platform === 'darwin' ? ['/opt/homebrew/bin', '/usr/local/bin'] : [])
    ]
      .filter(Boolean)
      .join(delimiter);
    return { directory, configuration: { ...this.toolchain, path } };
  }
  private parse(upload: unknown) {
    const supply = toBundlePackageSupply(decodePluginFiles(uploadSchema.parse(upload).files));
    const text = (path: string) => {
      const file = supply.files.find((file) => file.path === path);
      if (!file) throw Error('klein_plugin_asset_missing');
      return Buffer.from(file.content).toString('utf8');
    };
    const provenance = JSON.parse(text('provenance.json'));
    const legacy = provenance.schema === 'keeco.klein-plugin/1';
    const profile = z
      .object({
        key: z
          .string()
          .max(128)
          .regex(/^(?:@[a-z0-9][a-z0-9._-]*\/)?[a-z0-9][a-z0-9._-]*$/),
        name: z.string().min(1).max(128),
        version: z.string().regex(/^\d+\.\d+\.\d+$/)
      })
      .parse(provenance.profile);
    if (
      !this.layout ||
      profile.key !== supply.packageKey ||
      profile.version !== supply.originalVersion ||
      profile.key.startsWith('@keeco/') ||
      profile.key.startsWith('keeco-command-')
    )
      throw Error('klein_plugin_profile_invalid');
    // Pending v1 receipts can still install their original, approved templates.
    const web = provenance.schema === 'keeco.klein-web/1';
    const trusted =
      web && this.webTrust
        ? this.webTrust.templates
        : legacy
          ? new Map([
              ['index.mjs', 'c68297fc7d5cca3eed412435f7f217767408e9b4cb145758b58fe00af423f013'],
              [
                'skills/use-compiled-plugin/SKILL.md',
                '05466c3895e841ff9ce980caabc50c21ab1dd2c40e6752cb9ddf5cb0742eb274'
              ]
            ])
          : this.templateHashes;
    if (
      legacy &&
      hash(Buffer.from(JSON.stringify({ ...provenance.profile, version: '0.1.0' }))) !==
        '728c4423988356f72625973fc1423cc62bafa48c699b556fc9af488f31f05cb5'
    )
      throw Error('klein_plugin_profile_changed');
    const catalog = text('contracts/catalog.json');
    const document = JSON.parse(catalog);
    const manifest = JSON.parse(text('package.json'));
    const declared = manifest.keeco && Object.hasOwn(manifest.keeco, 'features');
    const layout = this.layout(
      { ...profile, version: supply.originalVersion },
      web,
      declared ? document : undefined
    );
    for (const [path, value] of Object.entries(layout))
      if (!isDeepStrictEqual(JSON.parse(text(path)), value))
        throw Error('klein_plugin_layout_changed');
    const allowed = new Set([
      ...Object.keys(layout),
      ...trusted.keys(),
      'contracts/catalog.json',
      ...(legacy ? ['contracts/interfaces.json', 'contracts/dependencies.json'] : []),
      'provenance.json'
    ]);
    if (supply.files.some((file) => !allowed.has(file.path)))
      throw Error('klein_plugin_unexpected_asset');
    // Receipts compiled before adjacent form labels were supported use the earlier reviewed pair.
    const previousWeb =
      web &&
      provenance.compilerPatchSha256 ===
        'fa2327467985d417756d8fb008b698970283105cd57d6eb0df878066450bdf74';
    for (const [path, digest] of trusted) {
      const actual = supply.files.find((file) => file.path === path)?.digest;
      // Older v2 receipts required an explicit tab and an input object for every call.
      const previousEntry =
        !legacy &&
        !web &&
        ((path === 'index.mjs' &&
          actual === 'sha256:bb3168aec7310c69b3499fc3bba2b1a9f7413cc1feb11a22897be2362f350d23') ||
          (path === 'skills/use-compiled-plugin/SKILL.md' &&
            actual === 'sha256:8cb7d0ba171dcb9917a8aa60bead9744866722a244440e84435a14d49ed65f35'));
      const expected =
        previousWeb && path === 'index.mjs'
          ? '32a1891e9d679859bb52cd209d15896c216587a11779adc78d5dd07ecbb8fb22'
          : digest;
      if (!previousEntry && actual !== 'sha256:' + expected)
        throw Error('klein_plugin_runtime_not_trusted');
    }
    if (web) {
      const graph = webPageCatalog.parse(document);
      if (
        !this.webTrust ||
        graph.schema !== 'fcompiler.ui-graph/1' ||
        provenance.commits.compiler !== this.webTrust.compiler ||
        provenance.commits.runtime !== this.webTrust.runtime ||
        (!previousWeb && provenance.compilerPatchSha256 !== this.webTrust.patch) ||
        provenance.runtimeSha256 !== trusted.get('runtime/ui-graph.mjs') ||
        provenance.catalogSha256 !== hash(Buffer.from(catalog)) ||
        !isDeepStrictEqual(provenance.exports, webOperations)
      ) {
        throw Error('klein_web_contract_invalid');
      }
      return { supply, operations: [...webOperations] };
    }
    const { tools } = browserReadCatalog.parse(document);
    z.array(
      z.object({
        description: z.string(),
        inputSchema: z.object({ type: z.literal('object') }),
        outputSchema: z.record(z.string(), z.unknown()),
        ...(legacy
          ? {}
          : {
              response: z.strictObject({
                mode: z.literal('auto'),
                fields: z.strictObject({ data: z.literal('') })
              })
            })
      })
    ).parse(document.tools);
    const operations = tools.map((tool) => tool.name);
    if (
      !this.upstream ||
      provenance.commits.compiler !== this.upstream.compiler ||
      provenance.compilerPatchSha256 !== this.upstream.patch
    )
      throw Error('klein_plugin_profile_changed');
    if (legacy) {
      const paths = z
        .array(z.object({ path: z.string(), method: z.literal('GET') }))
        .parse(provenance.profile.exports);
      if (
        tools.length !== paths.length ||
        paths.some(({ path }) => tools.filter((t) => t.request.path === path).length !== 1)
      )
        throw Error('klein_plugin_profile_changed');
    } else if (
      provenance.schema !== 'keeco.klein-plugin/2' ||
      document.schema !== 'fcompiler.capabilities/1' ||
      provenance.commits.runtime !== this.upstream.runtime ||
      provenance.runtimeSha256 !== trusted.get('runtime/catalog-executor.mjs') ||
      tools.length > 128
    ) {
      throw Error('klein_plugin_runtime_not_trusted');
    }
    if (legacy) {
      const hashes = z
        .record(z.string(), z.string().regex(/^[a-f0-9]{64}$/))
        .parse(provenance.sourceHashes);
      if (
        !Object.keys(hashes).length ||
        Object.keys(hashes).some(
          (path) =>
            path.startsWith('/') ||
            path.split(/[\\/]/).some((part) => !part || part === '..' || part === '.')
        )
      )
        throw Error('klein_plugin_source_invalid');
    }
    if (
      provenance.catalogSha256 !== hash(Buffer.from(catalog)) ||
      !isDeepStrictEqual(provenance.exports, operations) ||
      new Set(operations).size !== operations.length
    )
      throw Error('klein_plugin_contract_invalid');
    return { supply, operations };
  }
  validate(upload: unknown) {
    const { supply } = this.parse(upload);
    return { packageKey: supply.packageKey, artifactDigest: supply.digest };
  }
  async installGenerated(input: {
    actor: StandardActor;
    compiledPluginId: string;
    package: z.infer<typeof uploadSchema>;
    expectedArtifactDigest: string;
    origin: string | null;
    assertCurrent(): Promise<void>;
  }) {
    const { supply, operations } = this.parse(input.package);
    if (supply.digest !== input.expectedArtifactDigest) throw Error('klein_plugin_changed');
    const result = await installGeneratedBundle(this.options.service(), this.options.browser, {
      ...input,
      supply,
      producer: 'klein',
      receipt: input.compiledPluginId
    });
    return { ...result, operations };
  }
  async validateProgram(id: string) {
    if (id !== 'bundle.klein') throw Error('klein_plugin_dispatch_required');
    for (const [path, digest] of this.producerFiles)
      if ((await lstat(path)).isSymbolicLink() || hash(await readFile(path)) !== digest)
        throw Error('klein_package_materialization_changed');
  }
  private async materializeFiles(
    digest: string,
    files: readonly { path: string; bytes: Uint8Array }[]
  ) {
    const directory = join(this.options.directory, 'packages', digest.slice(7));
    await mkdir(directory, { recursive: true, mode: 0o700 });
    const physicalRoot = await realpath(this.options.directory);
    if ((await realpath(directory)) !== join(physicalRoot, 'packages', digest.slice(7)))
      throw Error('klein_package_directory_changed');
    for (const file of files) {
      const location = join(directory, file.path);
      await mkdir(dirname(location), { recursive: true, mode: 0o700 });
      if (
        (await realpath(dirname(location))) !== join(await realpath(directory), dirname(file.path))
      )
        throw Error('klein_package_directory_changed');
      try {
        const stat = await lstat(location);
        if (
          !stat.isFile() ||
          stat.isSymbolicLink() ||
          hash(await readFile(location)) !== hash(file.bytes)
        )
          throw Error('klein_package_materialization_changed');
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
        await writeFile(location, file.bytes, { flag: 'wx', mode: 0o600 });
      }
    }
    return directory;
  }
}
