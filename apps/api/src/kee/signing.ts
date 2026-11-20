import { createPrivateKey, createPublicKey, generateKeyPairSync, sign, verify } from 'node:crypto';
import type { KeeContribution } from '@keeco/contracts';
import {
  keeReadMessage,
  keeContributionSchema,
  keeSyncHeader,
  type KeeSyncHeader
} from '@keeco/contracts';
import type { OutboundCredentialSealer } from '@keeco/identity';
import type { SessionSqliteDatabase } from '@keeco/session';

// Schema parsing fixes field order on both sides, including after a JSONB round trip.
const bytes = (record: KeeContribution) =>
  Buffer.from(JSON.stringify(keeContributionSchema.parse(record)));
export const verifyKeeContribution = (record: KeeContribution, signature: string) =>
  verifyProof(record.identity, bytes(record), signature);
export const verifyKeeSync = (header: KeeSyncHeader, signature: string) =>
  verifyProof(header.identity, Buffer.from(JSON.stringify(keeSyncHeader.parse(header))), signature);
export function verifyProof(identity: string, data: Buffer, signature: string) {
  const encoded = identity.split('.')[1]!;
  try {
    const key = createPublicKey({
      key: Buffer.from(encoded, 'base64url'),
      format: 'der',
      type: 'spki'
    });
    return (
      key.asymmetricKeyType === 'ed25519' &&
      verify(null, data, key, Buffer.from(signature, 'base64url'))
    );
  } catch {
    return false;
  }
}

export class KeeSigningIdentity {
  constructor(
    private readonly db: SessionSqliteDatabase,
    private readonly vault: OutboundCredentialSealer
  ) {}
  async initialize() {
    await this.db.migrate('kee-signing-identity', 1, [
      {
        sql: `CREATE TABLE kee_signing_keys(
      subject_id TEXT PRIMARY KEY REFERENCES kee_subjects(id), public_key TEXT NOT NULL, sealed_key TEXT NOT NULL)`
      }
    ]);
  }
  private async keys(subjectId: string) {
    const read = async () =>
      (
        await this.db.query(
          'SELECT public_key,sealed_key FROM kee_signing_keys WHERE subject_id=?',
          [subjectId]
        )
      ).rows[0];
    const existing = await read();
    if (existing) return existing;
    const { publicKey, privateKey } = generateKeyPairSync('ed25519');
    const publicDer = publicKey.export({ format: 'der', type: 'spki' }).toString('base64url');
    const secret = await this.vault.seal(
      privateKey.export({ format: 'pem', type: 'pkcs8' }).toString(),
      Buffer.from('kee-signing:' + subjectId)
    );
    await this.db.query(
      'INSERT INTO kee_signing_keys(subject_id,public_key,sealed_key) VALUES(?,?,?) ON CONFLICT(subject_id) DO NOTHING',
      [subjectId, publicDer, secret]
    );
    return (await read())!;
  }
  async publicIdentity(subjectId: string) {
    return subjectId + '.' + String((await this.keys(subjectId)).public_key);
  }
  async signRead(
    subjectId: string,
    challenge: string,
    target: KeeContribution['target'],
    document: unknown
  ) {
    const row = await this.keys(subjectId);
    const key = createPrivateKey(
      await this.vault.unseal(String(row.sealed_key), Buffer.from('kee-signing:' + subjectId))
    );
    return sign(null, Buffer.from(keeReadMessage(challenge, target, document)), key).toString(
      'base64url'
    );
  }
  async sign(subjectId: string, record: KeeContribution | KeeSyncHeader) {
    const row = await this.keys(subjectId);
    if (record.identity !== subjectId + '.' + row.public_key)
      throw new Error('kee_identity_changed');
    const key = createPrivateKey(
      await this.vault.unseal(String(row.sealed_key), Buffer.from('kee-signing:' + subjectId))
    );
    return sign(
      null,
      record.operation === 'kee-session-sync-v1'
        ? Buffer.from(JSON.stringify(keeSyncHeader.parse(record)))
        : bytes(record),
      key
    ).toString('base64url');
  }
}
