import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto';

/**
 * Credential encryption at rest, byte-compatible with the legacy Go
 * `platform/secrets` box: AES-256-GCM over a 12-byte random nonce, serialized
 * as standard-base64(nonce || ciphertext || tag). Rows encrypted by the old
 * system decrypt as-is; rows this package writes decrypt there too. A keyring
 * keeps a bounded set of retired keys readable so rotation is a two-step
 * (rotate key → re-encrypt rows → retire old key), never a flag day.
 */

const KEY_SIZE = 32;
const NONCE_SIZE = 12;
const TAG_SIZE = 16;

/** Seed of the legacy deterministic development master key. */
const DEV_MASTER_KEY_SEED = 'tlaic-secrets-dev-master-key';
/** Key id reported for the legacy dev fallback so imported rows are visible. */
export const DEV_FALLBACK_KEY_ID = 'legacy-dev-fallback';

export type SecretsErrorCode =
  'secret_invalid_master_key' | 'secret_ciphertext_malformed' | 'secret_decrypt_failed';

export class SecretsError extends Error {
  readonly code: SecretsErrorCode;
  constructor(code: SecretsErrorCode, message: string) {
    super(message);
    this.name = 'SecretsError';
    this.code = code;
  }
}

export interface SecretsBoxOptions {
  /** Active master key: standard base64 of exactly 32 bytes. */
  masterKey?: string;
  /** Retired keys, newest-first, kept readable during a rotation window. */
  previousMasterKeys?: readonly string[];
  /**
   * Explicit opt-in to the legacy deterministic development key when no
   * masterKey is configured. Development/local only: it exists so historical
   * dev-encrypted rows round-trip and can be re-encrypted to a real key.
   * Production assemblies must configure a real master key.
   */
  allowDevFallback?: boolean;
}

interface KeyringKey {
  /** Stable identifier derived from the key material; never the material. */
  id: string;
  raw: Buffer;
  active: boolean;
}

export interface DecryptionInfo {
  plaintext: string;
  /** Keyring slot that authenticated the ciphertext. */
  keyId: string;
  /** The keyring's active slot — mismatch means the row needs re-encryption. */
  activeKeyId: string;
  /** True when decrypted by a retired (or legacy-dev) key. */
  needsReencryption: boolean;
}

export interface RotationRecord {
  /** Storage/table name the row lives in — for errors and applying updates. */
  storage: string;
  /** Row locator (id, tenant…) the apply step will target. */
  locator: string;
  /** Existing base64(nonce||ct||tag) value. */
  ciphertext: string;
  /** Additional authenticated data, when the row was sealed with one. */
  aad?: Uint8Array;
}

export interface PreparedRotation {
  record: RotationRecord;
  /** New ciphertext under the active key (AAD preserved). */
  ciphertext: string;
  /** The value the apply step can roll back to. */
  previousCiphertext: string;
  /** Slot that opened the old ciphertext. */
  previousKeyId: string;
}

function keyIdOf(raw: Buffer): string {
  return createHash('sha256').update(raw).digest('hex').slice(0, 16);
}

function decodeMasterKey(encoded: string, label: string): Buffer {
  let raw: Buffer;
  try {
    raw = Buffer.from(encoded, 'base64');
  } catch {
    throw new SecretsError('secret_invalid_master_key', `${label} is not valid base64`);
  }
  // Buffer.from ignores invalid characters instead of failing; length is the
  // reliable check that the input was canonical base64 of one 32-byte key.
  if (raw.length !== KEY_SIZE || raw.toString('base64') !== encoded) {
    throw new SecretsError(
      'secret_invalid_master_key',
      `${label} must be standard base64 of exactly ${KEY_SIZE} bytes`
    );
  }
  return raw;
}

function legacyDevMasterKey(): Buffer {
  return createHash('sha256').update(DEV_MASTER_KEY_SEED).digest();
}

/** Fresh random master key, standard base64 — for bootstrap and rotation. */
export function generateMasterKey(): string {
  return randomBytes(KEY_SIZE).toString('base64');
}

function seal(key: Buffer, nonce: Buffer, plaintext: string, aad?: Uint8Array): string {
  const cipher = createCipheriv('aes-256-gcm', key, nonce);
  if (aad) cipher.setAAD(aad);
  const ciphertext = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return Buffer.concat([nonce, ciphertext, tag]).toString('base64');
}

function open(key: Buffer, blob: Buffer, aad?: Uint8Array): string | null {
  if (blob.length < NONCE_SIZE + TAG_SIZE) return null;
  const nonce = blob.subarray(0, NONCE_SIZE);
  const body = blob.subarray(NONCE_SIZE, blob.length - TAG_SIZE);
  const tag = blob.subarray(blob.length - TAG_SIZE);
  try {
    const decipher = createDecipheriv('aes-256-gcm', key, nonce);
    if (aad) decipher.setAAD(aad);
    decipher.setAuthTag(tag);
    return Buffer.concat([decipher.update(body), decipher.final()]).toString('utf8');
  } catch {
    return null;
  }
}

export class SecretsBox {
  private readonly keys: KeyringKey[];

  constructor(options: SecretsBoxOptions = {}) {
    this.keys = [];
    if (options.masterKey !== undefined) {
      const raw = decodeMasterKey(options.masterKey, 'masterKey');
      this.keys.push({ id: keyIdOf(raw), raw, active: true });
    } else if (options.allowDevFallback) {
      this.keys.push({ id: DEV_FALLBACK_KEY_ID, raw: legacyDevMasterKey(), active: true });
    } else {
      throw new SecretsError(
        'secret_invalid_master_key',
        'No master key configured. Provide masterKey (base64, 32 bytes) or explicitly set allowDevFallback for local development.'
      );
    }
    const seen = new Set([this.keys[0]!.id]);
    (options.previousMasterKeys ?? []).forEach((encoded, index) => {
      const raw = decodeMasterKey(encoded, `previousMasterKeys[${index}]`);
      const id = keyIdOf(raw);
      if (seen.has(id)) return;
      seen.add(id);
      this.keys.push({ id, raw, active: false });
    });
  }

  get activeKeyId(): string {
    return this.keys[0]!.id;
  }

  get keyIds(): string[] {
    return this.keys.map((key) => key.id);
  }

  /** Seals plaintext under the active key: base64(nonce||ct||tag), AAD optional. */
  encrypt(plaintext: string, aad?: Uint8Array): string {
    return seal(this.keys[0]!.raw, randomBytes(NONCE_SIZE), plaintext, aad);
  }

  /** Decrypts and fails loudly on tamper or unknown key (never silently). */
  decrypt(ciphertext: string, aad?: Uint8Array): string {
    return this.decryptWithKeyInfo(ciphertext, aad).plaintext;
  }

  /**
   * Decrypts and reports which keyring slot authenticated the row, so
   * imported or not-yet-rotated rows are visible instead of silently kept
   * under a retired key.
   */
  decryptWithKeyInfo(ciphertext: string, aad?: Uint8Array): DecryptionInfo {
    const blob = Buffer.from(ciphertext, 'base64');
    if (blob.length < NONCE_SIZE + TAG_SIZE || blob.toString('base64') !== ciphertext) {
      throw new SecretsError(
        'secret_ciphertext_malformed',
        'Ciphertext is not base64(nonce||ciphertext||tag) in the legacy format'
      );
    }
    for (const key of this.keys) {
      const plaintext = open(key.raw, blob, aad);
      if (plaintext !== null) {
        return {
          plaintext,
          keyId: key.id,
          activeKeyId: this.keys[0]!.id,
          needsReencryption: key.id !== this.keys[0]!.id
        };
      }
    }
    // Message carries slot ids only — never key material or plaintext.
    throw new SecretsError(
      'secret_decrypt_failed',
      `Ciphertext did not authenticate under any keyring slot (tried ${this.keys.map((k) => k.id).join(', ')}). Tampered row or missing retired key.`
    );
  }

  /**
   * True when the box can authenticate the ciphertext with the ACTIVE key —
   * cheap gate for "already rotated" checks without exposing plaintext.
   */
  sealedByActiveKey(ciphertext: string, aad?: Uint8Array): boolean {
    const blob = Buffer.from(ciphertext, 'base64');
    return blob.length >= NONCE_SIZE + TAG_SIZE && open(this.keys[0]!.raw, blob, aad) !== null;
  }
}

/**
 * Two-phase key rotation, mirroring the legacy `secretsrotation.Prepare`:
 * every record is opened with the current keyring, re-sealed under the ACTIVE
 * key (AAD preserved) and verified to round-trip before any row is returned.
 * All-or-nothing — one bad record aborts the batch — and storage-agnostic:
 * the caller applies the prepared ciphertexts inside its own transaction, so
 * re-encryption never touches a source database it did not choose to write.
 */
export function prepareRotation(
  box: SecretsBox,
  records: readonly RotationRecord[]
): PreparedRotation[] {
  const prepared: PreparedRotation[] = [];
  for (const record of records) {
    if (!record.storage.trim() || !record.locator.trim() || !record.ciphertext.trim()) {
      throw new SecretsError(
        'secret_ciphertext_malformed',
        'Rotation record metadata is incomplete (storage/locator/ciphertext required)'
      );
    }
    const info = box.decryptWithKeyInfo(record.ciphertext, record.aad);
    const rotated = box.encrypt(info.plaintext, record.aad);
    if (box.decrypt(rotated, record.aad) !== info.plaintext) {
      throw new SecretsError(
        'secret_decrypt_failed',
        `Rotated ciphertext did not round-trip at ${record.storage}/${record.locator}`
      );
    }
    prepared.push({
      record,
      ciphertext: rotated,
      previousCiphertext: record.ciphertext,
      previousKeyId: info.keyId
    });
  }
  return prepared;
}
