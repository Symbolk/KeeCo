/**
 * Typed error surface of the secrets domain, isolated in its own zero-Node
 * module (the same pattern as @keeco/storage sqlite-errors.ts) so the portable
 * E-batch entries (crypto port, conformance checks, SecretsBox, portable
 * barrel) can throw and catch these without loading the Node entry.
 */

export type SecretsErrorCode =
  | 'secret_invalid_master_key'
  | 'secret_ciphertext_malformed'
  | 'secret_decrypt_failed'
  /** Host master key exists but is locked (OS keychain locked, session gone). */
  | 'secret_key_locked'
  /** No master key provisioned yet; bootstrap may create one. */
  | 'secret_key_missing'
  /** This host/build has no usable credential store for master keys. */
  | 'secret_key_unsupported'
  /** Transient host key provider failure; a retry may succeed. */
  | 'secret_key_unavailable'
  /** A host-supplied crypto capability is missing required members (E 批). */
  | 'secret_crypto_shape'
  /** No crypto capability registered or injected, and none can be assumed (E 批). */
  | 'secret_crypto_missing'
  /** Host witness challenge missing/empty (trusted host identity, E 批持续职责). */
  | 'secret_invalid_challenge';

export class SecretsError extends Error {
  readonly code: SecretsErrorCode;
  constructor(code: SecretsErrorCode, message: string) {
    super(message);
    this.name = 'SecretsError';
    this.code = code;
  }
}
