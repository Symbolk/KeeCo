import type { CredentialCodec, ProviderKind } from './types.js';
import { WebSearchError } from './types.js';
/** Wrap the existing SecretsBox; its authenticated plaintext binds ciphertext to tenant/provider. */
export class BoundCredentialCodec implements CredentialCodec {
  constructor(
    private readonly box: {
      encrypt(plaintext: string): string;
      decrypt(ciphertext: string): string;
    }
  ) {}
  async seal(
    scope: { tenantId: string; provider: ProviderKind; origin: string },
    secret: string
  ): Promise<string> {
    return this.box.encrypt(JSON.stringify({ version: 1, ...scope, secret }));
  }
  async open(
    scope: { tenantId: string; provider: ProviderKind; origin: string },
    ref: string
  ): Promise<string> {
    try {
      const value: unknown = JSON.parse(this.box.decrypt(ref));
      if (typeof value !== 'object' || value === null) throw new Error();
      const record = value as Record<string, unknown>;
      if (
        record['version'] !== 1 ||
        record['tenantId'] !== scope.tenantId ||
        record['provider'] !== scope.provider ||
        record['origin'] !== scope.origin ||
        typeof record['secret'] !== 'string' ||
        !record['secret']
      )
        throw new Error();
      return record['secret'];
    } catch {
      throw new WebSearchError('unavailable');
    }
  }
}
