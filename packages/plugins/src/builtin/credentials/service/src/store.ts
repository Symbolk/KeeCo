import { CredentialError, type CredentialKey } from './key.js';

/**
 * Presence only. Configuration surfaces use this and never receive the payload.
 * `writable` is true while this process can replace the record.
 */
export interface CredentialRecordInfo {
  readonly configured: boolean;
  readonly writable: boolean;
}

export interface CredentialRecordEntry {
  readonly key: CredentialKey;
}

/** One opened record. The payload is whatever its owning plugin stored. */
export interface OpenedCredential {
  readonly tenantId: string;
  readonly payload: unknown;
}

/**
 * Plugin-owned credential records. The payload is opaque JSON: the seam
 * stores and returns it, and only the owning plugin interprets the fields.
 * `modifyRecord` is the only write. Returning undefined leaves the record
 * untouched, so a refresh can read, decide, and replace under one lock.
 */
export interface CredentialStore {
  readRecord(tenantId: string, key: CredentialKey): Promise<unknown | undefined>;
  describeRecord(tenantId: string, key: CredentialKey): Promise<CredentialRecordInfo>;
  listRecords(tenantId: string): Promise<readonly CredentialRecordEntry[]>;
  modifyRecord(
    tenantId: string,
    key: CredentialKey,
    mutate: (current: unknown | undefined) => Promise<unknown | undefined> | unknown | undefined
  ): Promise<unknown | undefined>;
  deleteRecord(tenantId: string, key: CredentialKey): Promise<void>;
  /**
   * The single record for this key across tenants. Webhook ingress has no
   * tenant until the owning plugin opens the payload. Zero records is
   * unconfigured. More than one is ambiguous and must not be guessed.
   */
  readSole(key: CredentialKey): Promise<OpenedCredential | undefined>;
}

/** A grant payload is a JSON object. Arrays and scalars are not records. */
export function assertGrantPayload(value: unknown): Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new CredentialError(
      'credential_invalid_payload',
      'Credential payload must be a JSON object.'
    );
  }
  let encoded: string;
  try {
    encoded = JSON.stringify(value);
  } catch {
    throw new CredentialError(
      'credential_invalid_payload',
      'Credential payload must be a JSON object.'
    );
  }
  const roundTrip: unknown = JSON.parse(encoded);
  if (typeof roundTrip !== 'object' || roundTrip === null || Array.isArray(roundTrip)) {
    throw new CredentialError(
      'credential_invalid_payload',
      'Credential payload must be a JSON object.'
    );
  }
  return roundTrip as Record<string, unknown>;
}
