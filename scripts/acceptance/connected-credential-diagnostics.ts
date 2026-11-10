import type { OutboundCredentialSealer } from '@keeco/identity';

const safeCodes = new Set([
  'host_key_unavailable',
  'host_key_not_found',
  'host_key_invalid_material',
  'host_key_decrypt_failed',
  'host_key_storage_failed',
  'host_control_options_incomplete',
  'host_control_handshake_unavailable',
  'host_control_handshake_failed',
  'host_control_closed',
  'host_control_timeout',
  'host_control_protocol_error',
  'secret_invalid_master_key',
  'secret_ciphertext_malformed',
  'secret_decrypt_failed',
  'secret_key_locked',
  'secret_key_missing',
  'secret_key_unsupported',
  'secret_key_unavailable',
  'secret_crypto_shape',
  'secret_crypto_missing'
]);

type Phase = 'active_key' | 'seal' | 'unseal' | 'active_key_check';

/** Acceptance-only metadata. Never retain the error, message, key or ciphertext. */
export function connectedCredentialDiagnostics(owner: OutboundCredentialSealer) {
  let failure: { phase: Phase; code: string } | undefined;
  async function observe<T>(phase: Phase, work: () => Promise<T>): Promise<T> {
    try {
      return await work();
    } catch (error) {
      const code = error && typeof error === 'object' && 'code' in error ? error.code : undefined;
      failure = {
        phase,
        code: typeof code === 'string' && safeCodes.has(code) ? code : 'unclassified'
      };
      throw error;
    }
  }
  const sealer: OutboundCredentialSealer = {
    activeKeyId: () => observe('active_key', () => owner.activeKeyId()),
    seal: (plaintext, aad) => observe('seal', () => owner.seal(plaintext, aad)),
    unseal: (ciphertext, aad) => observe('unseal', () => owner.unseal(ciphertext, aad)),
    ...(owner.sealedByActiveKey
      ? {
          sealedByActiveKey: (ciphertext: string, aad?: Uint8Array) =>
            observe('active_key_check', () => owner.sealedByActiveKey!(ciphertext, aad))
        }
      : {})
  };
  return {
    sealer,
    explain(error: unknown): unknown {
      const code = error && typeof error === 'object' && 'code' in error ? error.code : undefined;
      if (
        !failure ||
        (code !== 'OUTBOUND_SECRETS_UNAVAILABLE' && code !== 'OUTBOUND_CREDENTIAL_UNREADABLE')
      )
        return error;
      return Object.assign(new Error(`${code} (${failure.phase}:${failure.code})`), {
        code,
        phase: failure.phase,
        secretsCode: failure.code
      });
    }
  };
}
