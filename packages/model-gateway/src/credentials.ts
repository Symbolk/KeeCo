import { SecretsBox, SecretsError } from '@keeco/secrets';
import { CatalogError } from './catalog/types.js';
import type { ProviderRecord } from './catalog/types.js';

/** View-layer credential state, mirroring the legacy provider contract. */
export type CredentialStatus = 'ok' | 'unavailable' | 'missing';

/**
 * first two + last two characters, `***` between; anything at or below four
 * runes is fully masked. The plaintext key is never emitted anywhere else.
 */
export function maskApiKey(plaintext: string): string {
  const runes = [...plaintext];
  if (runes.length <= 4) return '*'.repeat(runes.length);
  return `${runes.slice(0, 2).join('')}***${runes.slice(-2).join('')}`;
}

export interface ProviderCredentialView {
  readonly hasCredential: boolean;
  readonly credentialStatus: CredentialStatus;
  readonly apiKeyPreview: string | null;
}

/**
 * Credential boundary for provider api keys. The sealed ciphertext lives in
 * `model_providers.credential_ref` in the legacy AES-256-GCM format; plaintext
 * exists only inside this class, per adapter call, and only ever leaves it as
 * a masked preview. Failures surface key-slot ids (never material, never
 * plaintext) via `modelhub_credential_unavailable`.
 */
export class ProviderCredentialResolver {
  constructor(private readonly box: SecretsBox) {}

  /** Seal a plaintext key for storage. Legacy rows stay decryptable unchanged. */
  seal(plaintext: string): string {
    return this.box.encrypt(plaintext);
  }

  /**
   * Decrypt for an adapter call. This is the ONLY path from ciphertext to
   * plaintext; callers must not persist, log, or copy the return value.
   */
  resolve(provider: Pick<ProviderRecord, 'id' | 'credentialRef'>): string {
    if (!provider.credentialRef) {
      throw new CatalogError(
        'modelhub_credential_unavailable',
        503,
        `provider ${provider.id} has no stored credential`
      );
    }
    try {
      return this.box.decrypt(provider.credentialRef);
    } catch (error) {
      if (error instanceof SecretsError) {
        // Error text names the key slots that failed, never the material.
        throw new CatalogError(
          'modelhub_credential_unavailable',
          503,
          `provider ${provider.id} credential could not be opened: ${error.message}`
        );
      }
      throw error;
    }
  }

  /** Rotation-window read: cipher sealed by a non-active key needs re-encryption. */
  needsReencryption(credentialRef: string): boolean {
    if (!credentialRef) return false;
    try {
      return !this.box.sealedByActiveKey(credentialRef);
    } catch {
      return true;
    }
  }

  /** Controlled re-encryption of one provider's credential (never the old DB). */
  reencrypt(credentialRef: string): string {
    return this.box.encrypt(this.box.decrypt(credentialRef));
  }

  /** Masked view for API responses. Decrypt failures degrade to 'unavailable'. */
  describe(provider: Pick<ProviderRecord, 'id' | 'credentialRef'>): ProviderCredentialView {
    if (!provider.credentialRef) {
      return { hasCredential: false, credentialStatus: 'missing', apiKeyPreview: null };
    }
    try {
      return {
        hasCredential: true,
        credentialStatus: 'ok',
        apiKeyPreview: maskApiKey(this.box.decrypt(provider.credentialRef))
      };
    } catch {
      return { hasCredential: true, credentialStatus: 'unavailable', apiKeyPreview: null };
    }
  }
}
