import { mkdir, readFile, writeFile, lstat, realpath } from 'node:fs/promises';
import { join, dirname } from 'node:path';
import { createHash } from 'node:crypto';
import type { SqliteDatabase } from '@keeco/storage';
import { parseAppPackage, decodeAppPackageUpload, type ApplicationService } from '@keeco/app-store';
import {
  appPackageUploadSchema,
  type AppHostTarget,
  type AppOwner,
  type AppPackageUpload
} from '@keeco/contracts';
import type { ApprovedMcpExecutable } from '@keeco/protocol-mcp';
import {
  ApplicationMcpRuntime,
  admitDeclarativeApplicationVersion
} from './application-mcp-runtime.js';
import type { ApplicationEngineRegistration } from './application-engine-bridge.js';

const hash = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex');
const producerId = 'managed.klein.compiler';
export interface KleinToolchain {
  compilerRoot: string;
  runtimeRoot: string;
  python?: string;
}

/** Installation/lifecycle adapter only. Compilation and website execution belong
 * to the shipped Klein App and pinned GitHub engines, not this host module. */
export class KleinApplicationHost {
  private producerDirectory = '';
  private readonly trustedRuntime = new Map<string, string>();
  private readonly inventories = new Map<string, Map<string, string>>();
  readonly toolchain: KleinToolchain;
  constructor(
    private readonly options: {
      database: SqliteDatabase;
      applications: ApplicationService;
      mcp: ApplicationMcpRuntime;
      owner: AppOwner;
      target: AppHostTarget;
      directory: string;
      programs: Record<string, ApprovedMcpExecutable>;
      engines: Map<string, ApplicationEngineRegistration>;
      toolchain?: KleinToolchain;
    }
  ) {
    this.toolchain = options.toolchain ?? {
      compilerRoot: join(options.directory, 'toolchain/compiler'),
      runtimeRoot: join(options.directory, 'toolchain/runtime')
    };
  }
  async initialize() {
    const { database, applications, owner } = this.options;
    await database.migrate('klein-application-engines', 1, [
      {
        sql: `CREATE TABLE klein_application_engines (
      installation_id TEXT PRIMARY KEY, owner_id TEXT NOT NULL, app_id TEXT NOT NULL,
      version_id TEXT NOT NULL, artifact_digest TEXT NOT NULL, configuration_json TEXT NOT NULL)`
      }
    ]);
    const item = (await applications.catalog.list(owner)).find(
      (item) => item.key === 'lingji.klein'
    );
    if (!item?.publication.versionId) return;
    const versionId = item.publication.versionId;
    const upload = await applications.readVersionPackage(owner, item.id, versionId);
    this.producerDirectory = await this.materialize(upload);
    const files = decodeAppPackageUpload(upload);
    for (const name of ['server.mjs', 'host-adapter.mjs', 'capability-runner.py']) {
      const file = files.find((file) => file.path === `compiler/engine/${name}`);
      if (!file) throw Error('klein_runtime_template_missing');
      this.trustedRuntime.set(`engine/${name}`, hash(file.bytes));
    }
    const configuration = {
      compilerRoot: this.toolchain.compilerRoot,
      runtimeRoot: this.toolchain.runtimeRoot,
      ...(this.toolchain.python ? { python: this.toolchain.python } : {}),
      path: process.env.PATH ?? ''
    };
    await this.register(
      producerId,
      this.producerDirectory,
      'engine/klein-adapter.mjs',
      {
        resources: 'host',
        readOnlyBrowser: true,
        timeoutMs: 600000,
        capabilities: [
          'projects.source',
          'ids.allocate',
          'applications.validate',
          'applications.install'
        ],
        configuration
      },
      upload
    );
    const prior = (await applications.installations.list(owner)).filter(
      (row) => row.appId === item.id
    );
    if (
      !prior.length ||
      prior.some((row) => !['uninstalled', 'uninstalling'].includes(row.desiredState))
    )
      await this.install(item.id, versionId, producerId, [
        'klein.inspect',
        'klein.compile',
        'klein.install'
      ]);
    const records = (
      await database.query('SELECT * FROM klein_application_engines WHERE owner_id=?', [owner.id])
    ).rows;
    for (const row of records) {
      const installation = await applications.installations.get(owner, String(row.installation_id));
      if (
        !installation ||
        ['uninstalled', 'uninstalling'].includes(installation.desiredState) ||
        installation.requestedVersionId !== row.version_id
      )
        continue;
      const stored = await applications.readVersionPackage(
        owner,
        String(row.app_id),
        String(row.version_id)
      );
      const parsed = this.validateGenerated(stored);
      if (parsed.artifactDigest !== row.artifact_digest)
        throw Error('klein_runtime_package_changed');
      const directory = await this.materialize(stored);
      await this.register(
        `managed.klein.${installation.id}`,
        directory,
        'engine/host-adapter.mjs',
        {
          resources: 'browser',
          readOnlyBrowser: true,
          timeoutMs: 40000,
          configuration: JSON.parse(String(row.configuration_json))
        },
        stored
      );
      const catalog = JSON.parse(
        Buffer.from(
          decodeAppPackageUpload(stored).find((file) => file.path === 'contracts/catalog.json')!
            .bytes
        ).toString('utf8')
      );
      await this.configure(
        installation.id,
        `managed.klein.${installation.id}`,
        catalog.tools.map((tool: { name: string }) => tool.name),
        { recoverOnHostPulse: true }
      );
    }
  }
  validate(upload: unknown) {
    const parsed = parseAppPackage(decodeAppPackageUpload(appPackageUploadSchema.parse(upload)));
    return { definition: parsed.definition, artifactDigest: parsed.artifactDigest };
  }
  private validateGenerated(upload: AppPackageUpload) {
    const files = decodeAppPackageUpload(upload);
    const parsed = parseAppPackage(files);
    if (
      parsed.definition.kind !== 'external' ||
      parsed.definition.requirements.hosts.some((host) => host !== 'desktop')
    )
      throw Error('klein_package_host_invalid');
    for (const [path, digest] of this.trustedRuntime) {
      const file = files.find((file) => file.path === path);
      if (!file || hash(file.bytes) !== digest) throw Error('klein_package_runtime_not_trusted');
    }
    const catalogFile = files.find((file) => file.path === 'contracts/catalog.json');
    const provenanceFile = files.find((file) => file.path === 'provenance.json');
    if (!catalogFile || !provenanceFile) throw Error('klein_package_contract_missing');
    const catalog = JSON.parse(Buffer.from(catalogFile.bytes).toString('utf8'));
    const provenance = JSON.parse(Buffer.from(provenanceFile.bytes).toString('utf8'));
    if (
      provenance.catalogSha256 !== hash(catalogFile.bytes) ||
      !Array.isArray(catalog.tools) ||
      !catalog.tools.length ||
      catalog.tools.some((t: { request?: { method?: string } }) => t.request?.method !== 'GET')
    )
      throw Error('klein_package_contract_invalid');
    return parsed;
  }
  async installGenerated(input: {
    package: AppPackageUpload;
    expectedArtifactDigest: string;
    sourceRoot: string;
    projectId: string;
    origin: string;
    toolchain: KleinToolchain & { python: string };
    assertCurrent(): Promise<void>;
  }) {
    const { applications, owner, database } = this.options;
    const parsed = this.validateGenerated(input.package);
    if (parsed.artifactDigest !== input.expectedArtifactDigest)
      throw Error('klein_package_changed');
    if (
      input.toolchain.compilerRoot !== this.toolchain.compilerRoot ||
      input.toolchain.runtimeRoot !== this.toolchain.runtimeRoot ||
      (this.toolchain.python && input.toolchain.python !== this.toolchain.python) ||
      !input.toolchain.python
    )
      throw Error('klein_toolchain_changed');
    await input.assertCurrent();
    const { app, version } = await applications.importPersonalPackage(owner, input.package);
    await admitDeclarativeApplicationVersion(applications, owner, app.id, version.id);
    if (app.publication.versionId !== version.id)
      await applications.catalog.publish(owner, app.id, version.id, app.publication.revision);
    const installation = await this.ensureInstallation(app.id, version.id);
    const directory = await this.materialize(input.package);
    const id = `managed.klein.${installation.id}`;
    const configuration = {
      ...input.toolchain,
      sourceRoot: input.sourceRoot,
      projectId: input.projectId,
      origin: input.origin
    };
    await input.assertCurrent();
    await database.query(
      `INSERT INTO klein_application_engines (installation_id,owner_id,app_id,version_id,artifact_digest,configuration_json)
      VALUES (?,?,?,?,?,?) ON CONFLICT(installation_id) DO UPDATE SET version_id=excluded.version_id,artifact_digest=excluded.artifact_digest,configuration_json=excluded.configuration_json`,
      [
        installation.id,
        owner.id,
        app.id,
        version.id,
        parsed.artifactDigest,
        JSON.stringify(configuration)
      ]
    );
    await this.register(
      id,
      directory,
      'engine/host-adapter.mjs',
      { resources: 'browser', readOnlyBrowser: true, timeoutMs: 40000, configuration },
      input.package
    );
    const catalogFile = decodeAppPackageUpload(input.package).find(
      (file) => file.path === 'contracts/catalog.json'
    )!;
    const tools = JSON.parse(Buffer.from(catalogFile.bytes).toString('utf8')).tools.map(
      (t: { name: string }) => t.name
    ) as string[];
    await this.configure(installation.id, id, tools);
    await input.assertCurrent();
    const detail = await applications.installationDetail(owner, installation.id);
    return {
      appId: app.id,
      installationId: installation.id,
      artifactDigest: parsed.artifactDigest,
      state: detail.installation.observedState,
      tools,
      capabilities: await applications.capabilities(owner, installation.id, 'session')
    };
  }
  private async ensureInstallation(appId: string, versionId: string) {
    const { applications, owner, target } = this.options;
    const existing = (await applications.installations.list(owner)).find(
      (item) =>
        item.appId === appId &&
        item.requestedVersionId === versionId &&
        item.target.hostId === target.hostId &&
        !['uninstalled', 'uninstalling'].includes(item.desiredState)
    );
    return (
      existing ??
      applications.requestInstallation(owner, target, {
        appId,
        versionId,
        requestKey: `klein.${versionId}.${target.hostId}`,
        configuration: {}
      })
    );
  }
  private async install(appId: string, versionId: string, executableId: string, tools: string[]) {
    const installation = await this.ensureInstallation(appId, versionId);
    await this.configure(installation.id, executableId, tools, { recoverOnHostPulse: true });
  }
  private async configure(
    installationId: string,
    executableId: string,
    tools: string[],
    options: { recoverOnHostPulse?: boolean } = {}
  ) {
    const { applications, mcp, owner } = this.options;
    const installation = (await applications.installations.get(owner, installationId))!;
    const previous = await mcp.configuration(owner, installationId, 'engine');
    if (previous?.status === 'revoked') return; // User revocation survives restart.
    const approval =
      previous ??
      (await mcp.configure(owner, installationId, 'engine', {
        expectedInstallationRevision: installation.controlRevision,
        expectedRevision: null,
        transport: { kind: 'stdio', executableId, isolationProfile: 'operator-approved' },
        profile: '2025-11-25',
        tools,
        credentials: {}
      }));
    const bindings = await applications.installations.connections.list(owner, installationId);
    if (
      !bindings.some(
        (binding) =>
          binding.key === approval.connectionKey && binding.authority.reference === approval.id
      )
    ) {
      const current = (await applications.installations.get(owner, installationId))!;
      await applications.bindConnection(owner, installationId, {
        expectedRevision: current.controlRevision,
        key: approval.connectionKey,
        authority: { service: 'keeco.mcp', reference: approval.id },
        configuration: {}
      });
    } else if (!options.recoverOnHostPulse) {
      await applications.reconcileInstallation(owner, installationId);
    }
    // Startup restores the executable registry and durable connection first.
    // The shared host recovery pulse prepares existing installations, waiting
    // for any previous host lease to expire without blocking local startup.
  }
  private async materialize(upload: AppPackageUpload) {
    const files = decodeAppPackageUpload(upload),
      parsed = parseAppPackage(files);
    const directory = join(this.options.directory, 'packages', parsed.artifactDigest.slice(7));
    await mkdir(directory, { recursive: true, mode: 0o700 });
    const physicalRoot = await realpath(this.options.directory);
    if (
      (await realpath(directory)) !== join(physicalRoot, 'packages', parsed.artifactDigest.slice(7))
    )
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
  private async register(
    id: string,
    directory: string,
    adapter: string,
    registration: Omit<ApplicationEngineRegistration, 'entry' | 'sha256'>,
    upload: AppPackageUpload
  ) {
    const files = new Map(
      decodeAppPackageUpload(upload).map((file) => [join(directory, file.path), hash(file.bytes)])
    );
    this.inventories.set(id, files);
    this.options.programs[id] = {
      entry: process.execPath,
      args: [join(directory, 'engine/server.mjs')]
    };
    this.options.engines.set(id, {
      ...registration,
      entry: join(directory, adapter),
      sha256: files.get(join(directory, adapter))!
    });
  }
  async validateProgram(id: string) {
    for (const [path, digest] of this.inventories.get(id) ?? []) {
      if ((await lstat(path)).isSymbolicLink() || hash(await readFile(path)) !== digest)
        throw Error('klein_package_materialization_changed');
    }
  }
  isProducer(id: string) {
    return id === producerId;
  }
}
