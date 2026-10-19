import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import type { ArtifactService } from '@keeco/artifacts';
import { PackageStore } from '@keeco/harness';
import type { Pool } from 'pg';
import { agentCreatorContribution } from '@keeco/agent-creator';
import { skillCreatorContribution } from '@keeco/skill-creator';
import { firstPartyClosure, PublishedCodeRecovery } from '@keeco/plugins';
import {
  CreatorError,
  creatorDigest,
  type CreatorContribution,
  type CreatorPin
} from '@keeco/creator-runtime';

const exportsByPlugin: Readonly<Record<string, string>> = {
  '@keeco/agent-creator': 'agentCreatorContribution',
  '@keeco/skill-creator': 'skillCreatorContribution'
};

function closureDigest(pin: CreatorPin): string {
  return creatorDigest({
    contributionDigest: pin.code!.contributionDigest,
    artifacts: pin
      .code!.artifacts.map(({ name, version, digest }) => ({ name, version, digest }))
      .sort((a, b) => a.name.localeCompare(b.name))
  });
}

export interface CreatorCodeOptions {
  artifacts: Pick<ArtifactService, 'put' | 'open' | 'findLiveByDigest'>;
  tenantId: string;
  createdBy: string;
  directory: string;
  /** Defaults to this deployment, never an arbitrary user/model supplied path. */
  root?: string;
}

/** Both API and worker retain the same installation under a shared startup lock. */
export async function retainBuiltinCreatorCode(options: CreatorCodeOptions & { pool: Pool }) {
  const client = await options.pool.connect();
  const lock = `creator-code:${options.tenantId}`;
  try {
    await client.query('SELECT pg_advisory_lock(hashtextextended($1,0))', [lock]);
    const code = new CreatorCodeArchive(options);
    const skill = await code.retain(skillCreatorContribution());
    const agent = await code.retain(agentCreatorContribution());
    return { code, skill, agent };
  } finally {
    try {
      await client.query('SELECT pg_advisory_unlock(hashtextextended($1,0))', [lock]);
    } finally {
      client.release();
    }
  }
}

/** First-party Creator code retention using the existing verified package archive. */
export class CreatorCodeArchive {
  private readonly loaded = new Map<
    string,
    Promise<{
      contribution: CreatorContribution;
      module: Record<string, unknown>;
    }>
  >();
  constructor(private readonly options: CreatorCodeOptions) {}

  async retain(contribution: CreatorContribution): Promise<CreatorContribution> {
    if (!exportsByPlugin[contribution.pin.plugin])
      throw new CreatorError('creator_code_plugin_untrusted');
    const codes = await firstPartyClosure(
      this.options.root ?? fileURLToPath(new URL('../../../', import.meta.url)),
      [contribution.pin.plugin]
    );
    const artifacts: NonNullable<CreatorPin['code']>['artifacts'] = [];
    for (const code of codes) {
      // Startup is serialized above. Reuse verified bytes, not an upload attempt:
      // a failed attempt keeps its receipt and must not poison every later boot.
      const record =
        (await this.options.artifacts.findLiveByDigest(this.options.tenantId, code.digest)) ??
        (
          await this.options.artifacts.put({
            tenantId: this.options.tenantId,
            createdBy: this.options.createdBy,
            name: `creator-code-${code.name.replaceAll('/', '-')}`,
            mediaType: 'application/octet-stream',
            expectedDigest: code.digest,
            content: (async function* () {
              yield code.bytes;
            })()
          })
        ).record;
      if (record.digest !== code.digest) throw new CreatorError('creator_code_digest_mismatch');
      artifacts.push({
        name: code.name,
        version: code.version,
        digest: code.digest,
        tenantId: this.options.tenantId,
        artifactId: record.id
      });
    }
    const pin: CreatorPin = {
      ...contribution.pin,
      code: {
        schema: 'keeco.creator-code/v1',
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
    pin: CreatorPin
  ): Promise<{ contribution: CreatorContribution; module: Record<string, unknown> }> {
    const key = creatorDigest(pin);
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
    pin: CreatorPin
  ): Promise<{ contribution: CreatorContribution; module: Record<string, unknown> }> {
    const factoryName = exportsByPlugin[pin.plugin];
    if (!factoryName || pin.code?.schema !== 'keeco.creator-code/v1')
      throw new CreatorError('creator_code_binding_required');
    if (
      pin.digest !== closureDigest(pin) ||
      !pin.code.artifacts.some(
        (entry) => entry.name === pin.plugin && entry.version === pin.version
      ) ||
      new Set(pin.code.artifacts.map((entry) => entry.name)).size !== pin.code.artifacts.length
    )
      throw new CreatorError('creator_code_digest_mismatch');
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
    if (typeof factory !== 'function') throw new CreatorError('creator_code_factory_missing');
    const contribution = factory() as CreatorContribution;
    if (
      contribution.pin.plugin !== pin.plugin ||
      contribution.pin.version !== pin.version ||
      contribution.pin.configDigest !== pin.configDigest ||
      contribution.pin.digest !== pin.code.contributionDigest
    )
      throw new CreatorError('creator_code_contribution_mismatch');
    return { contribution: { ...contribution, pin: structuredClone(pin) }, module };
  }
}
