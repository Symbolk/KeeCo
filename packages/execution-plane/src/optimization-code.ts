import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import type { ArtifactService } from '@keeco/artifacts';
import { PackageStore } from '@keeco/harness';
import type { Pool } from 'pg';
import { agentOptimizerContribution } from '@keeco/agent-optimizer';
import { skillOptimizerContribution } from '@keeco/skill-optimizer';
import { firstPartyClosure, PublishedCodeRecovery } from '@keeco/plugins';
import {
  OptimizationError,
  optimizationDigest,
  type OptimizationStrategy,
  type OptimizationPin
} from '@keeco/optimization-runtime';

const exportsByPlugin: Readonly<Record<string, string>> = {
  '@keeco/agent-optimizer': 'agentOptimizerContribution',
  '@keeco/skill-optimizer': 'skillOptimizerContribution'
};

function closureDigest(pin: OptimizationPin): string {
  return optimizationDigest({
    contributionDigest: pin.code!.contributionDigest,
    artifacts: pin
      .code!.artifacts.map(({ name, version, digest }) => ({ name, version, digest }))
      .sort((a, b) => a.name.localeCompare(b.name))
  });
}

export interface OptimizationCodeOptions {
  artifacts: Pick<ArtifactService, 'put' | 'open'>;
  tenantId: string;
  createdBy: string;
  directory: string;
  /** Defaults to this deployment, never an arbitrary user/model supplied path. */
  root?: string;
}

/** Both API and worker retain the same installation under a shared startup lock. */
export async function retainBuiltinOptimizationCode(
  options: OptimizationCodeOptions & { pool: Pool }
) {
  const client = await options.pool.connect();
  const lock = `optimization-code:${options.tenantId}`;
  try {
    await client.query('SELECT pg_advisory_lock(hashtextextended($1,0))', [lock]);
    const code = new OptimizationCodeArchive(options);
    const skill = await code.retain(skillOptimizerContribution());
    const agent = await code.retain(agentOptimizerContribution());
    return { code, skill, agent };
  } finally {
    try {
      await client.query('SELECT pg_advisory_unlock(hashtextextended($1,0))', [lock]);
    } finally {
      client.release();
    }
  }
}

/** First-party Optimization code retention using the existing verified package archive. */
export class OptimizationCodeArchive {
  private readonly loaded = new Map<
    string,
    Promise<{
      contribution: OptimizationStrategy;
      module: Record<string, unknown>;
    }>
  >();
  constructor(private readonly options: OptimizationCodeOptions) {}

  async retain(contribution: OptimizationStrategy): Promise<OptimizationStrategy> {
    if (!exportsByPlugin[contribution.pin.plugin])
      throw new OptimizationError('optimization_code_plugin_untrusted');
    const codes = await firstPartyClosure(
      this.options.root ?? fileURLToPath(new URL('../../../', import.meta.url)),
      [contribution.pin.plugin]
    );
    const artifacts: NonNullable<OptimizationPin['code']>['artifacts'] = [];
    for (const code of codes) {
      const { record } = await this.options.artifacts.put({
        tenantId: this.options.tenantId,
        createdBy: this.options.createdBy,
        name: `optimization-code-${code.name.replaceAll('/', '-')}`,
        mediaType: 'application/octet-stream',
        idempotencyKey: `optimization-code:${code.digest}`,
        expectedDigest: code.digest,
        content: (async function* () {
          yield code.bytes;
        })()
      });
      if (record.digest !== code.digest)
        throw new OptimizationError('optimization_code_digest_mismatch');
      artifacts.push({
        name: code.name,
        version: code.version,
        digest: code.digest,
        tenantId: this.options.tenantId,
        artifactId: record.id
      });
    }
    const pin: OptimizationPin = {
      ...contribution.pin,
      code: {
        schema: 'keeco.optimization-code/v1',
        contributionDigest: contribution.pin.digest,
        artifacts
      }
    };
    pin.digest = closureDigest(pin);
    // Execute the same retained bytes that future processes will recover. Files
    // rebuilt during development cannot silently diverge from an already imported factory.
    return (await this.load(pin)).contribution;
  }

  load(
    pin: OptimizationPin
  ): Promise<{ contribution: OptimizationStrategy; module: Record<string, unknown> }> {
    const key = optimizationDigest(pin);
    const existing = this.loaded.get(key);
    if (existing) return existing;
    const pending = this.loadVerified(pin);
    this.loaded.set(key, pending);
    void pending.catch(() => {
      if (this.loaded.get(key) === pending) this.loaded.delete(key);
    });
    return pending;
  }

  private async loadVerified(
    pin: OptimizationPin
  ): Promise<{ contribution: OptimizationStrategy; module: Record<string, unknown> }> {
    const factoryName = exportsByPlugin[pin.plugin];
    if (!factoryName || pin.code?.schema !== 'keeco.optimization-code/v1')
      throw new OptimizationError('optimization_code_binding_required');
    if (
      pin.digest !== closureDigest(pin) ||
      !pin.code.artifacts.some(
        (entry) => entry.name === pin.plugin && entry.version === pin.version
      ) ||
      new Set(pin.code.artifacts.map((entry) => entry.name)).size !== pin.code.artifacts.length
    )
      throw new OptimizationError('optimization_code_digest_mismatch');
    const recovery = new PublishedCodeRecovery({
      source: this.options.artifacts,
      // Each closure is an immutable installation. Workspace builds can share
      // a manifest version while differing in bytes; never overwrite an older
      // installation or weaken PackageStore's per-installation immutability.
      packageStore: new PackageStore(join(this.options.directory, 'packages', pin.digest.slice(7))),
      pins: pin.code.artifacts,
      // Content digest is a cache identity, not a new business entity ID.
      publicationId: pin.digest,
      recoveryRoot: join(this.options.directory, 'recovery')
    });
    await recovery.stage();
    const module = await recovery.importModule(pin.plugin);
    const factory = module[factoryName];
    if (typeof factory !== 'function')
      throw new OptimizationError('optimization_code_factory_missing');
    const contribution = factory() as OptimizationStrategy;
    if (
      contribution.pin.plugin !== pin.plugin ||
      contribution.pin.version !== pin.version ||
      contribution.pin.configDigest !== pin.configDigest ||
      contribution.pin.digest !== pin.code.contributionDigest
    )
      throw new OptimizationError('optimization_code_contribution_mismatch');
    return { contribution: { ...contribution, pin: structuredClone(pin) }, module };
  }
}
