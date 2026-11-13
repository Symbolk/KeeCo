import { createRequire } from 'node:module';
import { mkdir, readFile, writeFile, lstat, realpath, symlink } from 'node:fs/promises';
import { join, dirname } from 'node:path';
import { createHash } from 'node:crypto';
import type { SqliteDatabase } from '@keeco/storage';
import { parseAppPackage, decodeAppPackageUpload, type ApplicationService } from '@keeco/app-store';
import { type AppHostTarget, type AppOwner, type AppPackageUpload } from '@keeco/contracts';
import type { ApprovedMcpExecutable } from '@keeco/protocol-mcp';
import {
  ApplicationMcpRuntime,
  admitDeclarativeApplicationVersion
} from './application-mcp-runtime.js';
import type { ApplicationEngineRegistration } from './application-engine-bridge.js';

const hash = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex');
export interface AppWeaveToolchain {
  upstreamRoot: string;
  upstreamSeal?: string;
  databaseSourcesFile?: string;
}
/** Only installation and lifecycle live in the host. Native analysis and the
 * generated-code broker are versioned files of the standard App package. */
export class AppWeaveApplicationHost {
  private readonly inventories = new Map<string, Map<string, string>>();
  private readonly templates = new Map<string, string>();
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
      toolchain?: AppWeaveToolchain;
    }
  ) {}
  async initialize() {
    const { applications, owner, database } = this.options;
    await database.migrate('appweave-application-engines', 1, [
      {
        sql: `CREATE TABLE appweave_application_engines (
      installation_id TEXT PRIMARY KEY, owner_id TEXT NOT NULL, app_id TEXT NOT NULL,
      version_id TEXT NOT NULL, artifact_digest TEXT NOT NULL)`
      }
    ]);
    const item = (await applications.catalog.list(owner)).find(
      (row) => row.key === 'lingji.appweave'
    );
    if (!item?.publication.versionId) return;
    const previous = (await applications.installations.list(owner)).filter(
      (row) => row.appId === item.id && row.target.hostId === this.options.target.hostId
    );
    const active = previous.find(
      (row) => !['uninstalled', 'uninstalling'].includes(row.desiredState)
    );
    // Publication does not retarget an existing installation. Its selected
    // version remains authoritative until an explicit version change.
    const versionId = active?.requestedVersionId ?? item.publication.versionId;
    const upload = await applications.readVersionPackage(owner, item.id, versionId);
    const directory = await this.materialize(upload);
    const files = decodeAppPackageUpload(upload);
    for (const path of [
      'engine/server.mjs',
      'engine/tools.mjs',
      'runtime/host-adapter.mjs',
      'runtime/worker.mjs',
      'runtime/contract.mjs'
    ]) {
      const file = files.find((f) => f.path === path);
      if (!file) throw Error('appweave_runtime_template_missing');
      this.templates.set(path, hash(file.bytes));
    }
    const toolchain = this.options.toolchain ?? {
      upstreamRoot: join(this.options.directory, 'toolchain/upstream'),
      databaseSourcesFile: join(this.options.directory, 'database-sources.json')
    };
    const configuration: Record<string, string> = {
      ...toolchain,
      path: [dirname(process.execPath), process.env.PATH ?? ''].join(':')
    };
    for (const component of ['engine', 'browser'])
      await this.register(
        `managed.appweave.${component}`,
        directory,
        'engine/host-adapter.mjs',
        component,
        {
          resources: component === 'engine' ? 'host' : 'browser',
          readOnlyBrowser: (input) =>
            input.toolName === 'appweave.capture' && input.arguments.mode === 'record',
          timeoutMs: 600000,
          capabilities: component === 'engine' ? ['artifacts.write', 'applications.install'] : [],
          configuration
        },
        upload
      );
    if (
      !previous.length ||
      previous.some((row) => !['uninstalled', 'uninstalling'].includes(row.desiredState))
    ) {
      const installation = await this.ensureInstallation(item.id, versionId);
      for (const component of ['engine', 'browser'])
        await this.configure(
          installation.id,
          component,
          `managed.appweave.${component}`,
          parseAppPackage(files).definition.capabilities.flatMap((capability) =>
            capability.kind === 'discovery' &&
            capability.component === component &&
            capability.exports.mode === 'allowlist'
              ? capability.exports.names
              : []
          ),
          { recoverOnHostPulse: true }
        );
    }
    for (const row of (
      await database.query('SELECT * FROM appweave_application_engines WHERE owner_id=?', [
        owner.id
      ])
    ).rows) {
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
      const { parsed, manifest } = this.validateGenerated(stored, false);
      if (parsed.artifactDigest !== row.artifact_digest)
        throw Error('appweave_generated_package_changed');
      await this.registerGenerated(installation.id, stored, manifest);
    }
  }
  private validateGenerated(upload: AppPackageUpload, currentTemplates = true) {
    const files = decodeAppPackageUpload(upload),
      parsed = parseAppPackage(files);
    for (const [path, digest] of currentTemplates ? this.templates : []) {
      const file = files.find((f) => f.path === path);
      if (!file || hash(file.bytes) !== digest) throw Error('appweave_runtime_not_trusted');
    }
    const bytes = files.find((f) => f.path === 'runtime/skill.json')?.bytes;
    if (!bytes) throw Error('appweave_skill_contract_missing');
    const manifest = JSON.parse(Buffer.from(bytes).toString('utf8')) as {
      id: string;
      site: { baseUrl: string };
      operations: { id: string; effect: string }[];
    };
    if (
      !/^[a-z][a-z0-9-]*$/.test(manifest.id) ||
      parsed.definition.key !== `appweave.${manifest.id}` ||
      parsed.definition.kind !== 'external' ||
      parsed.definition.requirements.hosts.some((host) => host !== 'desktop')
    )
      throw Error('appweave_generated_identity_invalid');
    const sourceManifest = files.find((f) => f.path === `skills/${manifest.id}/skill.json`);
    if (
      !sourceManifest ||
      JSON.stringify(JSON.parse(Buffer.from(sourceManifest.bytes).toString('utf8'))) !==
        JSON.stringify(manifest)
    )
      throw Error('appweave_generated_contract_changed');
    const origin = new URL(manifest.site.baseUrl);
    if (!['http:', 'https:'].includes(origin.protocol) || origin.username || origin.password)
      throw Error('appweave_origin_invalid');
    if (
      !Array.isArray(manifest.operations) ||
      !manifest.operations.length ||
      manifest.operations.some((op) => !['read', 'write', 'unknown'].includes(op.effect))
    )
      throw Error('appweave_operations_invalid');
    return { parsed, manifest };
  }
  async installGenerated(input: {
    package: AppPackageUpload;
    expectedArtifactDigest: string;
    assertCurrent(): Promise<void>;
  }) {
    const { applications, database, owner } = this.options;
    const { parsed, manifest } = this.validateGenerated(input.package);
    if (parsed.artifactDigest !== input.expectedArtifactDigest)
      throw Error('appweave_package_changed');
    await input.assertCurrent();
    const { app, version } = await applications.importPersonalPackage(owner, input.package);
    await admitDeclarativeApplicationVersion(applications, owner, app.id, version.id);
    if (app.publication.versionId !== version.id)
      await applications.catalog.publish(owner, app.id, version.id, app.publication.revision);
    const installation = await this.ensureInstallation(app.id, version.id);
    await input.assertCurrent();
    await database.query(
      `INSERT INTO appweave_application_engines (installation_id,owner_id,app_id,version_id,artifact_digest)
      VALUES (?,?,?,?,?) ON CONFLICT(installation_id) DO UPDATE SET version_id=excluded.version_id,artifact_digest=excluded.artifact_digest`,
      [installation.id, owner.id, app.id, version.id, parsed.artifactDigest]
    );
    await this.registerGenerated(installation.id, input.package, manifest);
    await input.assertCurrent();
    const detail = await applications.installationDetail(owner, installation.id);
    return {
      appId: app.id,
      installationId: installation.id,
      artifactDigest: parsed.artifactDigest,
      state: detail.installation.observedState,
      runtimeVerified: false,
      capabilities: await applications.capabilities(owner, installation.id, 'session')
    };
  }
  private async registerGenerated(
    installationId: string,
    upload: AppPackageUpload,
    manifest: {
      id: string;
      site: { baseUrl: string };
      operations: { id: string; effect: string }[];
    }
  ) {
    const directory = await this.materialize(upload),
      id = `managed.appweave.skill.${installationId}`;
    await this.register(
      id,
      directory,
      'runtime/host-adapter.mjs',
      'runtime',
      {
        resources: 'browser',
        readOnlyBrowser: (input) =>
          manifest.operations.some(
            (op) => input.toolName === 'appweave.run.' + op.id && op.effect === 'read'
          ),
        timeoutMs: 90000,
        configuration: {
          skillRoot: join(directory, 'skills', manifest.id),
          origin: new URL(manifest.site.baseUrl).origin
        }
      },
      upload
    );
    await this.configure(
      installationId,
      'engine',
      id,
      manifest.operations.map((op) => 'appweave.run.' + op.id)
    );
  }
  private async ensureInstallation(appId: string, versionId: string) {
    const { applications, owner, target } = this.options;
    const previous = (await applications.installations.list(owner)).find(
      (row) =>
        row.appId === appId &&
        row.target.hostId === target.hostId &&
        !['uninstalled', 'uninstalling'].includes(row.desiredState)
    );
    if (previous)
      return previous.requestedVersionId === versionId
        ? previous
        : applications.changeInstallationVersion(
            owner,
            previous.id,
            previous.controlRevision,
            versionId,
            previous.configuration
          );
    return applications.requestInstallation(owner, target, {
      appId,
      versionId,
      requestKey: `appweave.${versionId}.${target.hostId}`,
      configuration: {}
    });
  }
  private async configure(
    installationId: string,
    component: string,
    executableId: string,
    tools: string[],
    options: { recoverOnHostPulse?: boolean } = {}
  ) {
    const { applications, mcp, owner } = this.options;
    const installation = (await applications.installations.get(owner, installationId))!;
    const previous = await mcp.configuration(owner, installationId, component);
    if (previous?.status === 'revoked') return;
    const approval =
      previous?.versionId === installation.requestedVersionId
        ? previous
        : await mcp.configure(owner, installationId, component, {
            expectedInstallationRevision: installation.controlRevision,
            expectedRevision: previous?.revision ?? null,
            transport: { kind: 'stdio', executableId, isolationProfile: 'operator-approved' },
            profile: '2025-11-25',
            tools,
            credentials: {}
          });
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
    // Existing installations resume through shared host recovery; a surviving
    // old-host lease must not prevent the local host from accepting input.
  }
  private async materialize(upload: AppPackageUpload) {
    const files = decodeAppPackageUpload(upload),
      parsed = parseAppPackage(files);
    const directory = join(this.options.directory, 'packages', parsed.artifactDigest.slice(7));
    await mkdir(directory, { recursive: true, mode: 0o700 });
    if (
      (await realpath(directory)) !==
      join(await realpath(this.options.directory), 'packages', parsed.artifactDigest.slice(7))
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
    const dependencies = dirname(
      dirname(createRequire(import.meta.url).resolve('tsx/package.json'))
    );
    const link = join(directory, 'node_modules');
    try {
      await symlink(dependencies, link, 'dir');
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
    }
    if ((await realpath(link)) !== (await realpath(dependencies)))
      throw Error('appweave_dependencies_changed');
    return directory;
  }
  private async register(
    id: string,
    directory: string,
    adapter: string,
    component: string,
    registration: Omit<ApplicationEngineRegistration, 'entry' | 'sha256'>,
    upload: AppPackageUpload
  ) {
    const files = new Map(
      decodeAppPackageUpload(upload).map((file) => [join(directory, file.path), hash(file.bytes)])
    );
    this.inventories.set(id, files);
    this.options.programs[id] = {
      entry: process.execPath,
      args: [join(directory, 'engine/server.mjs'), component]
    };
    this.options.engines.set(id, {
      ...registration,
      entry: join(directory, adapter),
      sha256: files.get(join(directory, adapter))!
    });
  }
  async validateProgram(id: string) {
    for (const [path, digest] of this.inventories.get(id) ?? [])
      if ((await lstat(path)).isSymbolicLink() || hash(await readFile(path)) !== digest)
        throw Error('appweave_package_materialization_changed');
  }
  isProducer(id: string) {
    return id === 'managed.appweave.engine';
  }
}
