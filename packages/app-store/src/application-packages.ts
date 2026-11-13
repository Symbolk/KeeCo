import type { ArtifactService, ArtifactReferenceFact } from '@keeco/artifacts';
import {
  packApplicationBytes,
  unpackApplicationBytes,
  MAX_STORED_PACKAGE_BYTES
} from './application-package-bytes.js';
import { appOwnerSchema, type AppOwner, type AppPackageUpload } from '@keeco/contracts';
import { sha256BytesHex } from '@keeco/contracts/sha256';
import { newEntityId } from '@keeco/ids';
import { ApplicationError, type ApplicationDatabase } from './application-catalog.js';
import { decodeAppPackageUpload, parseAppPackage, type ParsedAppPackage } from './app-package.js';

/** Supplied by the existing host SecretsBox. No credentials or cipher implementation here. */
export interface ApplicationPackageCipher {
  seal(bytes: Uint8Array, aad: Uint8Array): Promise<Uint8Array>;
  open(bytes: Uint8Array, aad: Uint8Array): Promise<Uint8Array>;
}
type PackageRecord = {
  id: string;
  owner_kind: AppOwner['kind'];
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
const uploadKey = (row: PackageRecord) => `application-package:${row.generation_id}`;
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

/** Owner-private immutable package retention through ArtifactService, independent of publication.
 * An opaque partition is a storage namespace, never a tenant/account authorization claim. */
export class StoredApplicationPackages {
  private storage: { artifacts: ArtifactService; cipher: ApplicationPackageCipher } | undefined;
  constructor(private readonly db: ApplicationDatabase) {}

  attach(artifacts: ArtifactService, cipher: ApplicationPackageCipher) {
    if (this.storage) throw new ApplicationError('app_conflict');
    this.storage = { artifacts, cipher };
  }
  private available() {
    if (!this.storage) throw new ApplicationError('app_unavailable');
    return this.storage;
  }
  private async find(owner: AppOwner, packageDigest: string): Promise<PackageRecord | null> {
    return (
      ((
        await this.db.read(
          'SELECT * FROM application_packages WHERE owner_kind=? AND owner_id=? AND package_digest=?',
          [owner.kind, owner.id, packageDigest]
        )
      )[0] as PackageRecord | undefined) ?? null
    );
  }

  async retain(owner: AppOwner, input: AppPackageUpload): Promise<ParsedAppPackage> {
    const actor = appOwnerSchema.parse(owner);
    const files = decodeAppPackageUpload(input);
    const parsed = parseAppPackage(files);
    const { artifacts, cipher } = this.available();
    // Snapshot before awaiting anything: retained bytes must be the bytes we validated.
    const plaintext = packApplicationBytes(files);
    try {
      return await this.db.coordinate(async () => {
        let row = await this.find(actor, parsed.artifactDigest);
        if (!row) {
          const existingOwner = (
            await this.db.read(
              'SELECT partition_id FROM application_package_owners WHERE owner_kind=? AND owner_id=?',
              [actor.kind, actor.id]
            )
          )[0];
          const partition = existingOwner ? String(existingOwner['partition_id']) : newEntityId();
          if (!existingOwner)
            await this.db.write([
              {
                sql: 'INSERT INTO application_package_owners(owner_kind,owner_id,partition_id) VALUES(?,?,?)',
                params: [actor.kind, actor.id, partition]
              }
            ]);
          row = {
            id: newEntityId(),
            owner_kind: actor.kind,
            owner_id: actor.id,
            package_digest: parsed.artifactDigest,
            partition_id: partition,
            generation_id: newEntityId(),
            cipher_digest: null,
            cipher_size: null,
            artifact_id: null
          };
          await this.db.write([
            {
              sql: `INSERT INTO application_packages
              (id,owner_kind,owner_id,package_digest,partition_id,generation_id,created_at)
              VALUES(?,?,?,?,?,?,?)`,
              params: [
                row.id,
                actor.kind,
                actor.id,
                row.package_digest,
                row.partition_id,
                row.generation_id,
                new Date().toISOString()
              ]
            }
          ]);
        }
        if (row.artifact_id) {
          await this.readRecord(row);
          return parsed;
        }
        const previous = await artifacts.findByIdempotencyKey(row.partition_id, uploadKey(row));
        if (previous?.status === 'available') {
          // Recover the receipt lost between byte publication and package binding.
          await this.readRecord({ ...row, artifact_id: previous.id });
          await this.bind(row, previous.id);
          return parsed;
        }
        if (previous) await artifacts.retireMaterial(row.partition_id, uploadKey(row));
        const encrypted = await cipher.seal(plaintext, aad(row));
        if (!encrypted.byteLength || encrypted.byteLength > maxCipherBytes)
          throw new ApplicationError('app_invalid');
        row = {
          ...row,
          generation_id: newEntityId(),
          cipher_digest: digest(encrypted),
          cipher_size: encrypted.byteLength
        };
        // Persist generation identity before committing bytes so a restart can recover it.
        await this.db.write([
          {
            sql: `UPDATE application_packages SET generation_id=?,cipher_digest=?,cipher_size=?
            WHERE id=? AND artifact_id IS NULL`,
            params: [row.generation_id, row.cipher_digest, row.cipher_size, row.id],
            expectRows: 1
          }
        ]);
        const result = await artifacts.put({
          tenantId: row.partition_id,
          createdBy: row.owner_id,
          name: row.generation_id,
          mediaType,
          idempotencyKey: uploadKey(row),
          expectedDigest: row.cipher_digest!,
          content: (async function* () {
            yield encrypted;
          })()
        });
        await this.readRecord({ ...row, artifact_id: result.record.id });
        await this.bind(row, result.record.id);
        return parsed;
      });
    } finally {
      plaintext.fill(0);
    }
  }

  private bind(row: PackageRecord, artifactId: string) {
    return this.db.write([
      {
        sql: 'UPDATE application_packages SET artifact_id=? WHERE id=? AND generation_id=? AND artifact_id IS NULL',
        params: [artifactId, row.id, row.generation_id],
        expectRows: 1
      }
    ]);
  }

  async read(owner: AppOwner, packageDigest: string): Promise<AppPackageUpload> {
    const row = await this.find(appOwnerSchema.parse(owner), packageDigest);
    if (!row?.artifact_id) throw new ApplicationError('app_not_found');
    return this.readRecord(row);
  }

  async retained(fact: ArtifactReferenceFact): Promise<boolean> {
    return (
      (
        await this.db.read(
          'SELECT 1 FROM application_packages WHERE cipher_digest=? OR artifact_id=? LIMIT 1',
          [fact.digest, fact.artifactId]
        )
      ).length > 0
    );
  }

  private async readRecord(row: PackageRecord): Promise<AppPackageUpload> {
    const { artifacts, cipher } = this.available();
    if (!row.artifact_id || !row.cipher_size || row.cipher_size > maxCipherBytes)
      throw new ApplicationError('app_invalid');
    const { record, reader } = await artifacts.openReader(row.partition_id, row.artifact_id);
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
        throw new ApplicationError('app_invalid');
      const encrypted = new Uint8Array(row.cipher_size);
      let size = 0;
      for (;;) {
        const next = await reader.next();
        if (next.done) break;
        if (size + next.value.byteLength > encrypted.byteLength)
          throw new ApplicationError('app_invalid');
        encrypted.set(next.value, size);
        size += next.value.byteLength;
      }
      if (size !== encrypted.byteLength || digest(encrypted) !== row.cipher_digest)
        throw new ApplicationError('app_invalid');
      plaintext = await cipher.open(encrypted, aad(row));
      if (plaintext.byteLength > MAX_STORED_PACKAGE_BYTES)
        throw new ApplicationError('app_invalid');
      const upload = unpackApplicationBytes(plaintext);
      if (parseAppPackage(decodeAppPackageUpload(upload)).artifactDigest !== row.package_digest)
        throw new ApplicationError('app_invalid');
      return upload;
    } finally {
      plaintext?.fill(0);
      await reader.close();
    }
  }
}
