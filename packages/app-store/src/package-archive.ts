import { withdrawArchivedApplications } from './retired-catalog-migrations.js';
import type { ArtifactService, ArtifactReferenceFact } from '@keeco/artifacts';
import type { ArchivedMcpRegistration, ArchivedPackageOwner, ArchivedPackageBytes } from '@keeco/contracts';
import type { Pool } from 'pg';
import type { SqliteDatabase } from '@keeco/storage';
import type { ExternalArtifactCipher } from './external-publication-artifacts.js';
import { unpackApplicationBytes, MAX_STORED_PACKAGE_BYTES } from './application-package-bytes.js';
import { sha256BytesHex } from '@keeco/contracts/sha256';

type PackageRecord = {
  created_at: string;
  id: string;
  owner_kind: ArchivedPackageOwner['kind'];
  owner_id: string;
  package_digest: string;
  partition_id: string;
  generation_id: string;
  cipher_digest: string | null;
  cipher_size: number | null;
  artifact_id: string | null;
};
const mediaType = 'application/vnd.keeco.encrypted-application-package';
const maxCipherBytes = 128 * 1024 * 1024;
const digest = (bytes: Uint8Array) => `sha256:${sha256BytesHex(bytes)}`;
const aad = (row: PackageRecord) =>
  new TextEncoder().encode(
    JSON.stringify([
      'keeco-app-package-v1',
      row.owner_kind,
      row.owner_id,
      row.id,
      row.package_digest
    ])
  );

type ReadRows = (sql: string, params: (string | null)[]) => Promise<Record<string, unknown>[]>;

/** SQLite and PostgreSQL both support ->>. PostgreSQL also requires a cast from the historical TEXT columns. */
function registrationsSql(postgres: boolean) {
  const data = (column: string) => postgres ? column + '::jsonb' : column;
  const approval = data('m.record_json'), install = data('i.record_json');
  return `SELECT m.id, ${data('a.meta_json')} ->> 'name' AS name,
      ${approval} -> 'transport' ->> 'kind' AS kind,
      ${approval} -> 'transport' ->> 'url' AS url,
      ${approval} -> 'transport' ->> 'executableId' AS program
    FROM mcp_application_approvals m
    JOIN application_installations i ON i.id=m.installation_id AND i.owner_id=m.owner_id AND i.owner_kind=m.owner_kind
    JOIN applications a ON a.id=i.app_id AND a.owner_id=m.owner_id AND a.owner_kind=m.owner_kind
    JOIN application_versions v ON v.app_id=a.id AND v.id=(${approval} ->> 'versionId')
    WHERE m.owner_kind=? AND m.owner_id=? AND v.artifact_digest=? AND v.revoked_at IS NULL
      AND (${approval} ->> 'id')=m.id AND (${approval} ->> 'installationId')=i.id
      AND (${approval} ->> 'componentKey')=m.component_key AND (${approval} ->> 'artifactDigest')=v.artifact_digest
      AND (${approval} -> 'owner' ->> 'kind')=m.owner_kind AND (${approval} -> 'owner' ->> 'id')=m.owner_id
      AND (${approval} ->> 'status')='approved' AND (${install} ->> 'requestedVersionId')=v.id
      AND (${install} ->> 'desiredState') IN ('enabled','disabled') ORDER BY a.app_key,m.component_key,m.id`;
}

function httpHint(raw: unknown): Pick<Extract<ArchivedMcpRegistration, { transport:'streamable-http' }>, 'url'|'origin'> {
  if (typeof raw !== 'string' || raw.length > 2048) return {};
  let url: URL;
  try { url = new URL(raw); } catch { return {}; }
  const loopback = url.hostname === 'localhost' || url.hostname === '[::1]' ||
    /^127(?:\.\d{1,3}){3}$/.test(url.hostname);
  if (url.username || url.password || (url.protocol !== 'https:' && !(url.protocol === 'http:' && loopback)))
    return {};
  // Custom path segments and query parameters may be bearer credentials. Only
  // return a complete endpoint for conventional MCP paths without query data.
  if (!url.search && !url.hash && /^\/(?:mcp\/?|api\/mcp\/?|v[0-9]+\/mcp\/?)?$/.test(url.pathname))
    return { url: url.href };
  return { origin: url.origin };
}

/** Only retained, owner-private encrypted bytes are readable after retiring the runtime. */
export class ArchivedApplicationPackages {
  private storage?: { artifacts: ArtifactService; cipher: ExternalArtifactCipher };
  constructor(private readonly readRows: ReadRows, private readonly registrationQuery: string | null) {}
  attach(artifacts: ArtifactService, cipher: ExternalArtifactCipher) {
    this.storage = { artifacts, cipher };
  }
  async list(owner: ArchivedPackageOwner) {
    const rows = await this.readRows(
      'SELECT * FROM application_packages WHERE owner_kind=? AND owner_id=? AND cipher_digest IS NOT NULL ORDER BY created_at DESC',
      [owner.kind, owner.id]
    );
    const available = [];
    for (const row of rows as PackageRecord[]) {
      if (await this.artifactId(row))
        available.push({ digest: row.package_digest, created: row.created_at });
    }
    return available;
  }
  private async find(owner: ArchivedPackageOwner, digest: string) {
    const rows = await this.readRows(
      'SELECT * FROM application_packages WHERE owner_kind=? AND owner_id=? AND package_digest=?',
      [owner.kind, owner.id, digest]
    );
    return rows[0] as PackageRecord | undefined;
  }
  async read(
    owner: ArchivedPackageOwner,
    packageDigest: string
  ): Promise<ArchivedPackageBytes | null> {
    const row = await this.find(owner, packageDigest);
    if (!row) return null;
    const artifactId = await this.artifactId(row);
    return artifactId ? this.readRecord(row, artifactId) : null;
  }

  async mcpRegistrations(owner: ArchivedPackageOwner, digest: string, registered: readonly string[]): Promise<ArchivedMcpRegistration[]> {
    if (!this.registrationQuery || !(await this.find(owner, digest))) return [];
    const rows = await this.readRows(this.registrationQuery, [owner.kind, owner.id, digest]);
    const result: ArchivedMcpRegistration[] = [];
    for (const row of rows) {
      if (typeof row.id !== 'string' || typeof row.name !== 'string') continue;
      const entry = { id: row.id, name: row.name.slice(0,100) };
      if (row.kind === 'http') result.push({...entry, transport:'streamable-http', ...httpHint(row.url)});
      if (row.kind === 'stdio')
        result.push({...entry, transport:'stdio', ...(typeof row.program === 'string' && registered.includes(row.program) ? {command: row.program} : {})});
    }
    return result;
  }

  private async artifactId(row: PackageRecord): Promise<string | null> {
    if (row.artifact_id || !row.cipher_digest) return row.artifact_id;
    if (!this.storage) throw Error('package_archive_unavailable');
    // The old writer persisted this exact generation before uploading. A crash
    // after upload can lose the bind without losing its owner-scoped receipt.
    const receipt = await this.storage.artifacts.findByIdempotencyKey(
      row.partition_id,
      'application-package:' + row.generation_id
    );
    return receipt?.status === 'available' &&
      receipt.name === row.generation_id &&
      receipt.createdBy === row.owner_id &&
      receipt.mediaType === mediaType &&
      receipt.digest === row.cipher_digest &&
      receipt.sizeBytes === row.cipher_size
      ? receipt.id
      : null;
  }

  async retained(fact: ArtifactReferenceFact): Promise<boolean> {
    return (
      (
        await this.readRows(
          'SELECT 1 FROM application_packages WHERE cipher_digest=? OR artifact_id=? LIMIT 1',
          [fact.digest, fact.artifactId]
        )
      ).length > 0
    );
  }

  private async readRecord(row: PackageRecord, artifactId: string): Promise<ArchivedPackageBytes> {
    if (!this.storage) throw Error('package_archive_unavailable');
    const { artifacts, cipher } = this.storage;
    if (!row.cipher_size || row.cipher_size > maxCipherBytes)
      throw Error('package_archive_invalid');
    const { record, reader } = await artifacts.openReader(row.partition_id, artifactId);
    let plaintext: Uint8Array | undefined;
    try {
      if (
        record.tenantId !== row.partition_id ||
        record.createdBy !== row.owner_id ||
        record.name !== row.generation_id ||
        record.mediaType !== mediaType ||
        record.digest !== row.cipher_digest ||
        record.sizeBytes !== row.cipher_size
      )
        throw Error('package_archive_invalid');
      const encrypted = new Uint8Array(row.cipher_size);
      let size = 0;
      for (;;) {
        const next = await reader.next();
        if (next.done) break;
        if (size + next.value.byteLength > encrypted.byteLength)
          throw Error('package_archive_invalid');
        encrypted.set(next.value, size);
        size += next.value.byteLength;
      }
      if (size !== encrypted.byteLength || digest(encrypted) !== row.cipher_digest)
        throw Error('package_archive_invalid');
      plaintext = await cipher.open(encrypted, aad(row));
      if (plaintext.byteLength > MAX_STORED_PACKAGE_BYTES) throw Error('package_archive_invalid');
      return unpackApplicationBytes(plaintext, row.package_digest);
    } finally {
      plaintext?.fill(0);
      await reader.close();
    }
  }
}

export async function archivedApplicationPackages(db: Pool | SqliteDatabase) {
  if ('coordinate' in db) {
    await withdrawArchivedApplications(db);
    const existing = await db.query(
      "SELECT name FROM sqlite_master WHERE type='table' AND name IN ('application_packages','application_installations','application_versions','applications','mcp_application_approvals')"
    );
    const tables = new Set(existing.rows.map(row => row.name));
    return new ArchivedApplicationPackages(
      async (sql, params) => tables.has('application_packages') ? (await db.query(sql, params)).rows : [],
      tables.size === 5 ? registrationsSql(false) : null
    );
  }
  return new ArchivedApplicationPackages(async (sql, params) => {
    let i = 0;
    return (
      await db.query(
        sql.replace(/\?/g, () => '$' + ++i),
        params
      )
    ).rows;
  }, registrationsSql(true));
}
