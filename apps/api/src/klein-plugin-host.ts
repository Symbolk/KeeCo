import { planeWorkflowTrust, checkPlaneBundle } from './klein-plane-workflow.js';
import type { Page } from 'playwright';
import { pageTrialRequest, trialPageOperation } from './klein-page-trial.js';
import { webOperations, webPageCatalog } from './klein-web-mcp.js';
import { mkdir, readFile, writeFile, lstat, realpath } from 'node:fs/promises';
import { join, dirname, delimiter } from 'node:path';
import { userInfo } from 'node:os';
import { pathToFileURL } from 'node:url';
import { createHash } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { z } from 'zod';
import { toBundlePackageSupply } from '@keeco/imports';
import type { SqliteDatabase } from '@keeco/storage';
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

// Receipts from this release remain installable with their original reviewed bytes.
const previousToolchain = {
  runtime: '8bd738047e8da126e6efa2904fe495fc13735319',
  catalogExecutor: 'fd9395a7470a8addc90c029ea30848c9210e4dced6003a52baaed37185a7054c',
  webCompiler: '6bd0d8af1c8906ae1d1691b5cb1531617efd1212',
  webPatch: '3b7df52c8086301b2aced0d6179b4c478232a496283bed44a6e2ae0c0dae1164',
  webRuntime: 'a0813eeb3fa76fc4b9d2f68be1ada93606bee3aa675f6cce0e1e3c764e73f2e1'
} as const;

/** Generated code uses the standard Bundle owner. Only the desktop binding is host-local. */
export class KleinPluginHost {
  private planeTrust?: ReturnType<typeof planeWorkflowTrust>;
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
      database: SqliteDatabase;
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
    await this.options.database.migrate('klein-web-trials', 1, [
      {
        sql: `CREATE TABLE klein_web_trial_origins (
        tenant_id TEXT NOT NULL, user_id TEXT NOT NULL, producer_id TEXT NOT NULL, project_id TEXT NOT NULL,
        receipt_id TEXT NOT NULL, digest TEXT NOT NULL, origin TEXT NOT NULL,
        PRIMARY KEY(tenant_id,user_id,producer_id,project_id,receipt_id,digest,origin)
      )`
      }
    ]);
    this.planeTrust = planeWorkflowTrust(bundle);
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
    if (provenance.schema === 'keeco.plane-handoff/1') {
      if (!this.planeTrust) throw Error('klein_host_unavailable');
      const catalog = checkPlaneBundle(
        supply.files.map((f) => ({ path: f.path, bytes: f.content })),
        this.planeTrust
      );
      const layout = this.layout(profile, true, catalog);
      for (const [path, value] of Object.entries(layout))
        if (!isDeepStrictEqual(JSON.parse(text(path)), value))
          throw Error('klein_plugin_layout_changed');
      return { supply, operations: ['plane_workflow'] };
    }
    // Pending v1 receipts can still install their original, approved templates.
    const web = provenance.schema === 'keeco.klein-web/1';
    const previous = !legacy && provenance.commits?.runtime === previousToolchain.runtime;
    const trusted = new Map(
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
          : this.templateHashes
    );
    if (previous) {
      if (web) trusted.set('runtime/ui-graph.mjs', previousToolchain.webRuntime);
      else trusted.set('runtime/catalog-executor.mjs', previousToolchain.catalogExecutor);
    }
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
      previous &&
      provenance.compilerPatchSha256 ===
        'fa2327467985d417756d8fb008b698970283105cd57d6eb0df878066450bdf74';
    for (const [path, digest] of trusted) {
      const actual = supply.files.find((file) => file.path === path)?.digest;
      // The earlier web guide described needs_input only for missing controls.
      if (
        web &&
        path === 'skills/use-compiled-plugin/SKILL.md' &&
        actual === 'sha256:95165e46ea4d38e7af4b5982254f4ecc23ce7d1f8281b3f7a2e64926d92882a2'
      )
        continue;
      // Older v2 receipts required an explicit tab and an input object for every call.
      const previousEntry =
        previous &&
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
        provenance.commits.compiler !==
          (previous ? previousToolchain.webCompiler : this.webTrust.compiler) ||
        (!previous && provenance.commits.runtime !== this.webTrust.runtime) ||
        (!previousWeb &&
          provenance.compilerPatchSha256 !==
            (previous ? previousToolchain.webPatch : this.webTrust.patch)) ||
        provenance.runtimeSha256 !== trusted.get('runtime/ui-graph.mjs') ||
        provenance.catalogSha256 !== hash(Buffer.from(catalog)) ||
        !isDeepStrictEqual(provenance.exports, webOperations)
      ) {
        throw Error('klein_web_contract_invalid');
      }
      return { supply, operations: [...webOperations], graph };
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
      (!previous && provenance.commits.runtime !== this.upstream.runtime) ||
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
  prepareWebTrial(
    admitted: Record<string, unknown>,
    value: unknown,
    author: { tenantId: string; userId: string; producerId: string }
  ) {
    const request = pageTrialRequest.parse(admitted);
    const command = z
      .strictObject({
        package: uploadSchema,
        compiledPluginId: z.uuidv7(),
        projectId: z.uuidv7(),
        expectedArtifactDigest: z.string()
      })
      .parse(value);
    if (command.compiledPluginId !== request.compiledPluginId) throw Error('klein_receipt_changed');
    const { supply, graph } = this.parse(command.package);
    if (supply.digest !== command.expectedArtifactDigest) throw Error('klein_plugin_changed');
    if (!graph) throw Error('klein_web_trial_requires_web_package');
    return {
      projectId: command.projectId,
      run: async (page: Page, check: () => Promise<void>) => {
        const result = await trialPageOperation(page, request, supply.digest, graph, check);
        if (result.status === 'passed') {
          await check();
          await this.options.database.query(
            'INSERT INTO klein_web_trial_origins (tenant_id,user_id,producer_id,project_id,receipt_id,digest,origin) VALUES (?,?,?,?,?,?,?) ON CONFLICT DO NOTHING',
            [
              author.tenantId,
              author.userId,
              author.producerId,
              command.projectId,
              command.compiledPluginId,
              supply.digest,
              result.origin
            ]
          );
        }
        return result;
      }
    };
  }
  async installGenerated(input: {
    actor: StandardActor;
    producerId: string;
    projectId: string;
    compiledPluginId: string;
    package: z.infer<typeof uploadSchema>;
    expectedArtifactDigest: string;
    origin: string | null;
    assertCurrent(): Promise<void>;
  }) {
    const { supply, operations, graph } = this.parse(input.package);
    if (supply.digest !== input.expectedArtifactDigest) throw Error('klein_plugin_changed');
    let origin = input.origin;
    if (graph && !origin) {
      await input.assertCurrent();
      const result = await this.options.database.query(
        'SELECT origin FROM klein_web_trial_origins WHERE tenant_id=? AND user_id=? AND producer_id=? AND project_id=? AND receipt_id=? AND digest=? ORDER BY origin LIMIT 2',
        [
          input.actor.tenantId,
          input.actor.subjectId,
          input.producerId,
          input.projectId,
          input.compiledPluginId,
          supply.digest
        ]
      );
      if (result.rows.length > 1)
        return {
          state: 'needs_input',
          reason: 'multiple_trial_origins',
          artifactDigest: supply.digest,
          message:
            '此候选插件已在多个网站通过试跑。请指定目标网站在当前会话中的标签 resourceId，再安装。'
        };
      origin = result.rows[0] ? String(result.rows[0].origin) : null;
    }
    const result = await installGeneratedBundle(this.options.service(), this.options.browser, {
      ...input,
      origin,
      supply,
      producer: 'klein',
      receipt: input.compiledPluginId
    });
    return { ...result, operations, ...(origin ? { websiteOrigin: origin } : {}) };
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
