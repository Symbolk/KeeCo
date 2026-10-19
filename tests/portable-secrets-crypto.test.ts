import { describe, expect, it } from 'vitest';
import {
  SecretsBox,
  SecretsError,
  assertSecretsCryptoShape,
  nodeSecretsCrypto,
  secretsCryptoConformanceChecks,
  setDefaultSecretsCrypto,
  type SecretsCrypto
} from '@keeco/secrets';

/**
 * E 批/EC-07 M2 platform-isolation evidence for the secrets domain: the crypto
 * capability port, its Node reference implementation (shape + full conformance
 * suite + known-answer vectors), injection reachability into SecretsBox, the
 * fail-closed default registry, and byte-format continuity with pre-port
 * ciphertext (the legacy-format fixture was derived independently against
 * node:crypto and must decrypt through the ported box unchanged).
 * Sources only, never executed during development.
 */

describe('data: secrets crypto capability shape checks', () => {
  it('accepts the Node reference and rejects incomplete capabilities', () => {
    expect(() => assertSecretsCryptoShape(nodeSecretsCrypto)).not.toThrow();

    let caught: unknown;
    try {
      assertSecretsCryptoShape({});
    } catch (error) {
      caught = error;
    }
    expect(caught).toMatchObject({ code: 'secret_crypto_shape' });

    expect(() =>
      assertSecretsCryptoShape({
        sha256: nodeSecretsCrypto.sha256,
        randomBytes: nodeSecretsCrypto.randomBytes
      })
    ).toThrow(/aes256GcmOpen/);
  });
});

describe('data: secrets crypto conformance (Node reference implementation)', () => {
  for (const check of secretsCryptoConformanceChecks()) {
    it(`${check.group}: ${check.name}`, () => {
      check.run(nodeSecretsCrypto);
    });
  }
});

describe('data: secrets box crypto injection reachability', () => {
  interface CallLog {
    sha256: number;
    seal: number;
    open: number;
    random: number;
  }

  function fakeCrypto(log: CallLog, markerPlaintext: Uint8Array): SecretsCrypto {
    const fixedDigest = new Uint8Array(32).fill(0xab);
    const _fixedNonce = new Uint8Array(12).fill(0x01);
    return {
      sha256() {
        log.sha256 += 1;
        return fixedDigest;
      },
      randomBytes(length: number) {
        log.random += 1;
        return new Uint8Array(length).fill(0x02);
      },
      utf8Encode: (text: string) => nodeSecretsCrypto.utf8Encode(text),
      utf8Decode: (bytes: Uint8Array) => nodeSecretsCrypto.utf8Decode(bytes),
      base64Encode: (bytes: Uint8Array) => nodeSecretsCrypto.base64Encode(bytes),
      base64Decode: (text: string) => nodeSecretsCrypto.base64Decode(text),
      aes256GcmSeal(_key: Uint8Array, _nonce: Uint8Array, plaintext: Uint8Array) {
        log.seal += 1;
        return {
          ciphertext: new Uint8Array(plaintext).fill(0x03),
          tag: new Uint8Array(16).fill(0x04)
        };
      },
      aes256GcmOpen() {
        log.open += 1;
        // Marker plaintext on the first call so the keyring loop finds a hit;
        // null afterwards so a second call proves the loop stopped.
        return log.open === 1 ? markerPlaintext : null;
      }
    };
  }

  it('keyring ids, seal output and open results all flow through the injected capability', () => {
    const masterKey = nodeSecretsCrypto.base64Encode(new Uint8Array(32).fill(0x11));
    const log: CallLog = { sha256: 0, seal: 0, open: 0, random: 0 };
    const box = new SecretsBox(
      { masterKey },
      fakeCrypto(log, nodeSecretsCrypto.utf8Encode('marker'))
    );

    // keyIdOf derived from the fixed digest 0xab…: first 16 hex chars.
    expect(box.activeKeyId).toBe('ab'.repeat(8));
    expect(log.sha256).toBeGreaterThan(0);

    // seal(): nonce(0x02×12) || ciphertext(0x03×len) || tag(0x04×16).
    const sealed = box.encrypt('hello');
    expect(sealed).toBe(
      nodeSecretsCrypto.base64Encode(
        new Uint8Array([...Array(12).fill(0x02), ...Array(5).fill(0x03), ...Array(16).fill(0x04)])
      )
    );
    expect(log.seal).toBe(1);
    expect(log.random).toBeGreaterThan(0);

    // open(): the keyring loop returns the marker plaintext from slot 1.
    expect(box.decrypt(sealed)).toBe('marker');
    expect(log.open).toBe(1);
  });

  it('a capability whose open always fails surfaces the typed decrypt failure', () => {
    const masterKey = nodeSecretsCrypto.base64Encode(new Uint8Array(32).fill(0x22));
    const refusing: SecretsCrypto = {
      ...nodeSecretsCrypto,
      aes256GcmOpen: () => null
    };
    const box = new SecretsBox({ masterKey }, refusing);
    const sealed = new SecretsBox({ masterKey }, nodeSecretsCrypto).encrypt('real');
    expect(() => box.decryptWithKeyInfo(sealed)).toThrowError(SecretsError);
    try {
      box.decryptWithKeyInfo(sealed);
    } catch (error) {
      expect(error).toMatchObject({ code: 'secret_decrypt_failed' });
    }
  });
});

describe('data: secrets crypto default registry (fail-closed)', () => {
  it('construction without a default or explicit capability is typed-fatal, and recoverable', () => {
    const masterKey = nodeSecretsCrypto.base64Encode(new Uint8Array(32).fill(0x33));
    setDefaultSecretsCrypto(undefined);
    try {
      // Explicit capability still works while the default is cleared.
      expect(new SecretsBox({ masterKey }, nodeSecretsCrypto).encrypt('x')).toBeTruthy();

      let caught: unknown;
      try {
        new SecretsBox({ masterKey });
      } catch (error) {
        caught = error;
      }
      expect(caught).toMatchObject({ code: 'secret_crypto_missing' });
    } finally {
      setDefaultSecretsCrypto(nodeSecretsCrypto);
    }
    // Restored: zero-argument construction works again.
    expect(new SecretsBox({ masterKey }).decrypt(new SecretsBox({ masterKey }).encrypt('x'))).toBe(
      'x'
    );
  });
});

describe('data: secrets byte-format continuity across the port refactor', () => {
  // Derived independently (Node 24 node:crypto): legacy dev master key, all-zero
  // nonce, plaintext 'legacy-format-check', serialized base64(nonce||ct||tag).
  const LEGACY_FIXTURE = 'AAAAAAAAAAAAAAAAcfAb9r/8LihQ82wlCWw/py9CK0GaiHBGbAWUBjh7f6DKIMI=';

  it('decrypts a pre-port legacy-format row through the ported box', () => {
    const box = new SecretsBox({ allowDevFallback: true });
    expect(box.decrypt(LEGACY_FIXTURE)).toBe('legacy-format-check');
    expect(box.decryptWithKeyInfo(LEGACY_FIXTURE).keyId).toBe('legacy-dev-fallback');
  });

  it('default-registry boxes and explicitly-crypto boxes interoperate on the same keyring', () => {
    const masterKey = nodeSecretsCrypto.base64Encode(nodeSecretsCrypto.randomBytes(32));
    const viaDefault = new SecretsBox({ masterKey });
    const viaExplicit = new SecretsBox({ masterKey }, nodeSecretsCrypto);
    expect(viaExplicit.decrypt(viaDefault.encrypt('端云 interop'))).toBe('端云 interop');
    expect(viaExplicit.activeKeyId).toBe(viaDefault.activeKeyId);
  });
});
