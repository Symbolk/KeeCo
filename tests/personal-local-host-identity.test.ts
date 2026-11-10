import { describe, expect, it } from 'vitest';

import {
  HOST_IDENTITY_DOMAIN,
  SecretsBox,
  SecretsError,
  TrustedHostIdentity,
  deriveHostId,
  nodeSecretsCrypto,
  setDefaultSecretsCrypto
} from '@keeco/secrets';

// 受信宿主 ID 分配（goal 行 18 第十四片）：hostId 从活跃主密钥确定性派生、
// 分配幂等零注册表；hostId 是标识不是凭据——持有性证明=witness。全链走
// SecretsCrypto 端口，可移植 barrel 装载（与桌面 Node 同 KAT/同语义）。

// Standard base64 of EXACTLY 32 bytes (the frozen master-key shape): 32×0x07
// and 32×0x08. The previous 48-char spellings decoded to 35 bytes and made
// every constructor throw `secret_invalid_master_key` (T1259 E-HID fixture
// defect); the pinned KAT below was always computed over the 32-byte key.
const KEY_A = 'BwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwc=';
const KEY_B = 'CAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAg=';
/** Pinned KAT: sha256("keeco/host-identity/v1" || 0x00 || 32×0x07). */
const HOST_ID_A = 'h1_c9e59d8e16539171b0bff232e9d4c6dc55e4b57dfc7f3b9dba8f1746f60ca734';

describe('data: trusted host identity allocation (goal-line 受信宿主ID分配, E 批持续职责)', () => {
  it('derives deterministically from the master key — allocation is idempotent', () => {
    const one = new TrustedHostIdentity({ masterKey: KEY_A }, nodeSecretsCrypto);
    const two = new TrustedHostIdentity({ masterKey: KEY_A }, nodeSecretsCrypto);
    expect(one.current().hostId).toBe(HOST_ID_A);
    expect(two.current().hostId).toBe(one.current().hostId);
    expect(one.current().hostId).toMatch(/^h1_[0-9a-f]{64}$/);
  });

  it('distinct keys mint distinct host ids (never name-based merging)', () => {
    const a = new TrustedHostIdentity({ masterKey: KEY_A }, nodeSecretsCrypto);
    const b = new TrustedHostIdentity({ masterKey: KEY_B }, nodeSecretsCrypto);
    expect(a.current().hostId).not.toBe(b.current().hostId);
    expect(a.current().keyId).not.toBe(b.current().keyId);
  });

  it('hostId is an identifier, not a credential: it is not a keyId and derives through the port', () => {
    const a = new TrustedHostIdentity({ masterKey: KEY_A }, nodeSecretsCrypto);
    expect(a.current().hostId).not.toBe(a.current().keyId);
    expect(a.current().keyId).toMatch(/^[0-9a-f]{16}$/);
    // KAT flows through the capability port: a fixed digest mints a fixed id shape.
    const fake = {
      ...nodeSecretsCrypto,
      sha256: (_input: Uint8Array) => new Uint8Array(32).fill(0xab)
    };
    const derived = deriveHostId(fake, new Uint8Array(32).fill(7));
    expect(derived).toBe('h1_' + 'ab'.repeat(32));
  });

  it('witness proves possession: roundtrip verified, wrong challenge rejected', () => {
    const host = new TrustedHostIdentity({ masterKey: KEY_A }, nodeSecretsCrypto);
    const witness = host.issueWitness('challenge-1401');
    expect(host.verifyWitness('challenge-1401', witness)).toBe('verified');
    expect(host.verifyWitness('challenge-1402', witness)).toBe('rejected');
    expect(witness.witness).not.toContain('challenge-1401');
  });

  it('tampered witness / forged hostId / foreign keyring are typed apart', () => {
    const host = new TrustedHostIdentity({ masterKey: KEY_A }, nodeSecretsCrypto);
    const witness = host.issueWitness('challenge-1401');
    // Tamper: flip one base64 body char (keep length).
    const chars = witness.witness.split('');
    const flipAt = chars.length - 3;
    chars[flipAt] = chars[flipAt] === 'A' ? 'B' : 'A';
    expect(host.verifyWitness('challenge-1401', { ...witness, witness: chars.join('') })).toBe(
      'rejected'
    );
    // Forged hostId on an otherwise-valid witness must not pass.
    expect(
      host.verifyWitness('challenge-1401', { ...witness, hostId: 'h1_' + '00'.repeat(32) })
    ).toBe('rejected');
    // A witness claiming a key this keyring never held is a different host.
    const other = new TrustedHostIdentity({ masterKey: KEY_B }, nodeSecretsCrypto);
    expect(host.verifyWitness('challenge-1401', other.issueWitness('challenge-1401'))).toBe(
      'unknown_host'
    );
  });

  it('witness blobs are domain-separated from row ciphertexts (AAD binding)', () => {
    const host = new TrustedHostIdentity({ masterKey: KEY_A }, nodeSecretsCrypto);
    const witness = host.issueWitness('challenge-1401');
    const box = new SecretsBox({ masterKey: KEY_A }, nodeSecretsCrypto);
    // Opening the witness WITHOUT the witness AAD must fail loudly.
    expect(() => box.decrypt(witness.witness)).toThrowError(SecretsError);
  });

  it('rotation mints a new hostId and keeps prior identities queryable', () => {
    const before = new TrustedHostIdentity({ masterKey: KEY_A }, nodeSecretsCrypto);
    const after = new TrustedHostIdentity(
      { masterKey: KEY_B, previousMasterKeys: [KEY_A] },
      nodeSecretsCrypto
    );
    expect(after.current().hostId).not.toBe(before.current().hostId);
    expect(after.historical().map((info) => info.hostId)).toEqual([before.current().hostId]);
    // A retired-key witness still proves that historical identity existed.
    const oldWitness = before.issueWitness('challenge-legacy');
    expect(after.verifyWitness('challenge-legacy', oldWitness)).toBe('verified');
  });

  it('no master key means no identity — fail-closed, never an ephemeral id', () => {
    expect(() => new TrustedHostIdentity({}, nodeSecretsCrypto)).toThrowError(SecretsError);
    try {
      new TrustedHostIdentity({}, nodeSecretsCrypto);
      expect.unreachable('constructor must throw');
    } catch (error) {
      expect(error instanceof SecretsError && error.code).toBe('secret_key_missing');
    }
    const host = new TrustedHostIdentity({ masterKey: KEY_A }, nodeSecretsCrypto);
    expect(() => host.issueWitness('')).toThrowError(SecretsError);
  });

  it('registry fail-closed on the portable path: no default capability → typed error', () => {
    setDefaultSecretsCrypto(undefined);
    try {
      expect(() => new TrustedHostIdentity({ masterKey: KEY_A })).toThrowError(SecretsError);
    } finally {
      setDefaultSecretsCrypto(nodeSecretsCrypto);
    }
    // With the Node default restored, zero-argument construction works again.
    expect(new TrustedHostIdentity({ masterKey: KEY_A }).current().hostId).toBe(HOST_ID_A);
  });

  it('domain label is part of the derivation contract', () => {
    expect(HOST_IDENTITY_DOMAIN).toBe('keeco/host-identity/v1');
  });
});
