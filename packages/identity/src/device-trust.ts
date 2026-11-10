import type { LoginDeviceMetadata } from './login-devices.js';

/**
 * Device trust port (B batch, EC-03b/EC-04 identity side).
 *
 * The thin connection plugin and the /api/v1 pairing routes (A01) call this
 * port; identity owns the trust decisions. Every method derives the acting
 * account from PRESENTED proof — a session token, an invitation code, or a
 * device key — never from a caller-supplied accountId (I07). An invitation
 * only ever binds a device row to the INVITING account: it grants no session,
 * no credential copy, and no management right over the issuer's other devices
 * (I12), and binding a new device never touches other devices' sessions
 * (I15).
 */

/** The only pairing purposes this batch defines; collaboration invitations are
 * a different flow (session participants, A03) and must not ride this port. */
export const PAIRING_PURPOSES = ['device-connect'] as const;
export type PairingPurpose = (typeof PAIRING_PURPOSES)[number];

export type DeviceTrustErrorCode =
  | 'PAIRING_NOT_FOUND'
  | 'PAIRING_EXPIRED'
  | 'PAIRING_ALREADY_USED'
  | 'PAIRING_REVOKED'
  | 'PAIRING_TOO_MANY_ATTEMPTS'
  | 'PAIRING_PURPOSE_UNSUPPORTED'
  | 'DEVICE_AUTH_REQUIRED'
  | 'DEVICE_NOT_FOUND'
  | 'DEVICE_BLOCKED'
  | 'DEVICE_CREDENTIAL_MISSING'
  | 'DEVICE_CREDENTIAL_EXPIRED'
  | 'DEVICE_KEY_ALREADY_BOUND'
  | 'ENDPOINT_INVALID'
  | 'OUTBOUND_RECORD_INVALID'
  | 'OUTBOUND_NOT_REGISTERED'
  | 'OUTBOUND_CREDENTIAL_CHANGED'
  /** No usable host keyring (locked/missing/unsupported/shape): sealing and
   * unsealing refuse — never a dev-key or plaintext fallback on this path. */
  | 'OUTBOUND_SECRETS_UNAVAILABLE'
  /** The row still holds legacy plaintext (pre-v8): refusing until the
   * audited, idempotent `sealLegacyOutboundCredentials()` migration has run. */
  | 'OUTBOUND_CREDENTIAL_UNSEALED'
  /** The sealed row does not authenticate (tampered blob or a retired key
   * the keyring no longer holds): refuse, never fall back. */
  | 'OUTBOUND_CREDENTIAL_UNREADABLE';

export class DeviceTrustError extends Error {
  constructor(
    readonly code: DeviceTrustErrorCode,
    readonly statusCode = 403
  ) {
    super(
      {
        PAIRING_NOT_FOUND: '配对邀请不存在或已失效。',
        PAIRING_EXPIRED: '配对邀请已过期，请重新发起。',
        PAIRING_ALREADY_USED: '配对邀请已被使用，不能重复确认。',
        PAIRING_REVOKED: '配对邀请已被撤销。',
        PAIRING_TOO_MANY_ATTEMPTS: '配对邀请尝试次数已用尽，请重新发起。',
        PAIRING_PURPOSE_UNSUPPORTED: '不支持的配对用途。',
        DEVICE_AUTH_REQUIRED: '请重新登录后管理设备。',
        DEVICE_NOT_FOUND: '未找到此登录设备。',
        DEVICE_BLOCKED: '此设备已被禁止访问，请在其他设备中恢复访问权限。',
        DEVICE_CREDENTIAL_MISSING: '该设备没有可轮换的设备凭据。',
        DEVICE_CREDENTIAL_EXPIRED: '设备凭据已过离线硬期限，需重新配对。',
        DEVICE_KEY_ALREADY_BOUND: '该设备密钥已绑定其他设备身份，不能重复使用。',
        ENDPOINT_INVALID: '设备端点必须是含主机名的 http(s) 绝对地址，且不含凭据或查询串。',
        OUTBOUND_RECORD_INVALID: '出站登记记录无效：目标 scope、租户、代次或硬期限字段不合法。',
        OUTBOUND_CREDENTIAL_CHANGED: '出站凭据或账号连接已改变，不能应用旧轮换结果。',
        OUTBOUND_NOT_REGISTERED: '该目标没有在案的出站登记，无法就地轮换。',
        OUTBOUND_SECRETS_UNAVAILABLE:
          '本机主密钥环不可用（密钥库锁定、未配置或形状不符），出站凭据无法加解密。',
        OUTBOUND_CREDENTIAL_UNSEALED:
          '出站凭据仍是未迁移的旧明文记录，须先执行密封迁移后才能读取。',
        OUTBOUND_CREDENTIAL_UNREADABLE: '出站凭据密文无法认证（已篡改或缺少退休主密钥），拒绝使用。'
      }[code]
    );
  }
}

export interface PairingInvitationIssued {
  invitationId: string;
  /** Raw invitation value — returned exactly once; only its hash is stored. */
  code: string;
  purpose: PairingPurpose;
  expiresAt: string;
  maxAttempts: number;
}

export interface PairingConsumed {
  /** The inviting account — the new device joins THIS accountId (I03). */
  accountId: string;
  deviceId: string;
  generation: number;
  /**
   * Tenant of the inviting account at the ISSUING host — the consuming
   * side's own membership fact (batch 8 ruling (a)): an initiator that just
   * paired toward this host records it for delegation scope pre-checks,
   * instead of needing a separate bootstrap-side read. Derived from the
   * invitation's account, never caller-supplied.
   */
  tenantId: string;
  /**
   * Offline hard deadline of the issued credential generation; null = the
   * issuing host set no deadline (this host's pairing currently always
   * issues none). Batch 8: the initiator's outbound registry persists it so
   * expiry is refused locally, before any wire.
   */
  expiresAt: string | null;
}

export interface DeviceCredentialRotated {
  deviceId: string;
  generation: number;
  retiredGeneration: number;
  /** Hard deadline of the NEW generation; null = no deadline (see PairingConsumed.expiresAt). */
  expiresAt: string | null;
}

export type DeviceCredentialStatus =
  | {
      state: 'eligible';
      deviceId: string;
      accountId: string;
      generation: number;
      expiresAt: string | null;
    }
  | { state: 'blocked'; deviceId: string; accountId: string }
  | {
      state: 'expired';
      deviceId: string;
      accountId: string;
      generation: number;
      expiresAt: string;
    };

/**
 * One paired device as the read-only connection view shows it (A05 status
 * view; the route maps this onto contracts' ConnectionSummary). Presentation
 * facts only: no key hashes, no addresses, no session material. `degraded`
 * is a serving-side freshness policy this authority never guesses, and the
 * fixed presentation constants (`direction: 'inbound'`, `scopes: []`) are
 * assigned by the route, not asserted here.
 */
export interface DeviceConnectionView {
  readonly id: string;
  readonly status: 'pending' | 'active' | 'revoked' | 'expired';
  readonly credentialGeneration: number;
  readonly peer: { kind: 'desktop' | 'web' | 'cloud' | 'mobile' | 'device'; label: string };
  readonly establishedAt: string;
  readonly lastSeenAt: string;
  readonly expiresAt: string | null;
}

export interface DeviceTrustPort {
  /** Issue a single-use invitation from an authenticated session. */
  createPairingInvitation(input: {
    token: string;
    purpose: PairingPurpose;
    ttlMs?: number;
    maxAttempts?: number;
  }): Promise<PairingInvitationIssued>;

  /** Revoke an outstanding invitation issued by the caller's account. */
  revokePairingInvitation(input: { token: string; invitationId: string }): Promise<void>;

  /**
   * Consume an invitation with a device key the NEW device generated locally.
   * Burns one attempt first (committed independently), then binds the device
   * atomically — a failed bind leaves the invitation unconsumed but one
   * attempt poorer, so repeated hostile confirmations exhaust it (H07).
   */
  consumePairingInvitation(input: {
    code: string;
    deviceKey: string;
    metadata: LoginDeviceMetadata;
    /**
     * Self-reported base URL of the CONSUMING device (batch 8 ruling (b)):
     * validated before the attempt burn (H07) and learned as
     * source='pairing' exactly once with the identity it creates — the
     * issuer's endpoint registry learns where the new device lives.
     */
    endpointHint?: string;
  }): Promise<PairingConsumed>;

  /** Retire the authenticated device's active credential and issue the next
   * generation. Sessions and other devices are untouched (I15). */
  rotateDeviceCredential(input: {
    token: string;
    nextDeviceKey: string;
  }): Promise<DeviceCredentialRotated>;

  /**
   * Credential-authenticated twin of `rotateDeviceCredential` (03b production
   * gap, A01 request): the initiator-side enrollment flow holds only the
   * device key it was issued — never an `acs_` account session — so the
   * authorized management path must accept the credential itself. The
   * presented CURRENT key is the whole proof: the active, unretired,
   * unexpired generation of an unblocked device on an active account, judged
   * exactly like `resolveDevicePrincipal`. Same atomic swap as the session
   * twin (retire the pre-read generation, insert generation+1, sync the
   * devices row, audit) with the same fail-closed taxonomy and no key echo.
   */
  rotateDeviceCredentialWithKey(input: {
    currentDeviceKey: string;
    nextDeviceKey: string;
  }): Promise<DeviceCredentialRotated>;

  /** Credential facts for gates: eligibility, offline hard deadline, binding.
   * Unknown keys resolve to null — no existence leak (I07). */
  deviceCredentialStatus(input: { deviceKey: string }): Promise<DeviceCredentialStatus | null>;

  /** Short connection lease for the thin transport plugin (PG 0242 parity). */
  leaseDeviceConnection(input: { token: string; connectionId: string }): Promise<boolean>;

  /** HTTP callers must present their session; omitted only by trusted host cleanup. */
  releaseDeviceConnection(connectionId: string, token?: string): Promise<void>;

  /**
   * Read-only connection-view facts for every device paired to the account
   * the PRESENTED session token belongs to (A05 status view). Like every
   * other method the account is derived from proof, never caller-supplied
   * (I07) — a route bug cannot list another account's devices. Status
   * precedence: blocked ⇒ revoked; live connection lease ⇒ active;
   * last_seen within the presence window ⇒ pending; otherwise expired.
   */
  listDevices(input: { token: string }): Promise<readonly DeviceConnectionView[]>;

  /**
   * Operator-facing learn/clear of a device's endpoint (the setDeviceEndpoint
   * half of the registry). The acting account comes from the presented token
   * and the device must belong to it (I07) — a foreign device is
   * indistinguishable from a missing one. `baseUrl: null` forgets. Credential
   * rotation deliberately never touches endpoints: rotating is the SAME
   * device continuing, not a new identity.
   */
  setDeviceEndpoint(input: {
    token: string;
    deviceId: string;
    baseUrl: string | null;
  }): Promise<void>;
}

/** Where a device's endpoint fact was learned — provenance, never authority. */
export type DeviceEndpointSource = 'pairing' | 'lease' | 'operator';

/** Routing fact for edge delegations: where `device:<id>` traffic is sent. */
export interface DeviceEndpoint {
  /** Absolute http(s) base URL (no userinfo, no query) exactly as learned. */
  readonly baseUrl: string;
  /** Trust-clock learning time, epoch milliseconds. */
  readonly learnedAt: number;
  readonly source: DeviceEndpointSource;
}

/**
 * Composition-side read of the device endpoint registry (A04 initiator's
 * `device:<id>` scope). Deliberately NOT on DeviceTrustPort: that port's
 * contract derives every decision from PRESENTED proof (I07), while this is
 * a trusted-directory lookup by id — the same split as the catalog account
 * resolver. The null contract is total: unpaired device, blocked (revoked),
 * every credential generation past its offline hard deadline, or nothing
 * ever learned — all null, and the liveness join lives HERE so no adapter
 * can forget it; a stale row under a dead device never steers traffic.
 * `cloud:<tenantId>` and `local:<tenantId>` never consult this port.
 */
export interface DeviceEndpointPort {
  endpointOf(deviceId: string): Promise<DeviceEndpoint | null>;
}

/**
 * One target this host holds an outbound delegation credential toward
 * (batch 8, user-inspection item 03b): the durable initiator-side twin of a
 * successful remote pairing consume. The `deviceKey` is USABLE client
 * material — this host presents it to the target on every delegation call —
 * so it is kept SEALED at rest (P1 repair 2026-10-18: AES-256-GCM through the
 * injected host keyring; the column carries only base64(nonce||ct||tag) and
 * the keyring slot id, never plaintext). The inbound invitation/credential
 * tables store hashes because a RELAY sees those values in transit; the roles
 * reverse here, so the client side keeps a recoverable secret instead.
 * `targetScope` is
 * the delegation target's scope spelling; its vocabulary is A04's frozen
 * executionScope face — this registry treats it as an opaque identity and
 * never parses it.
 */
/** Identity attested by the verified account-device consume flow, never inferred from a target URL. */
export interface OutboundAccountLink {
  readonly linkId: string;
  readonly accountId: string;
  readonly deviceId: string;
}
export interface OutboundTargetCredential {
  readonly accountLink?: OutboundAccountLink;
  readonly targetScope: string;
  readonly deviceKey: string;
  /** Credential generation at the target (1 after consume, +1 per rotation). */
  readonly generation: number;
  /** Hard deadline at the target; null = none. Floored-time comparisons only. */
  readonly expiresAt: string | null;
  /** Normalized target endpoint (validateEndpointBaseUrl spelling). */
  readonly baseUrl: string;
  /** Tenant id AT the target, for delegation_scope_mismatch pre-checks. */
  readonly targetTenantId: string;
  /** When this enrollment was first learned, trust-clock epoch ms. */
  readonly learnedAt: number;
  /** When the credential facts last changed (record/rotate), epoch ms. */
  readonly updatedAt: number;
}

/**
 * Three-answer read for the initiator's credential source — structurally
 * the composition's OutboundDelegationCredentialSource answer set: `ok`
 * carries the enrollment key (and the facts the composition pre-checks
 * with), `unavailable` is a NAMED local refusal for an enrollment whose
 * hard deadline has passed (the row stays on disk — a rotation can still
 * recover it), and null means nothing is registered toward that target at
 * all. Expiry is judged against floored effective time HERE, so a rolled
 * -back clock can never revive a deadline (H14) and no adapter re-derives
 * it inconsistently.
 */
export type OutboundCredentialLookup =
  ({ kind: 'ok' } & OutboundTargetCredential) | { kind: 'unavailable'; reason: string };

/** Full-row upsert — lands after a remote consume succeeded (per-call live). */
export interface OutboundCredentialRecordInput {
  accountLink?: OutboundAccountLink;
  targetScope: string;
  deviceKey: string;
  generation: number;
  expiresAt?: string | null;
  baseUrl: string;
  targetTenantId: string;
}

/** Credential-swap update — lands after the target's rotate succeeded; the
 * enrollment facts (baseUrl, tenant) are preserved, only the key advances. */
export interface OutboundCredentialRotateInput {
  /** Snapshot captured before requesting rotation from the remote authority. */
  expected: OutboundTargetCredential;
  targetScope: string;
  deviceKey: string;
  generation: number;
  expiresAt?: string | null;
}

/** Enrollment endpoint facts for scope resolution (batch 8 revision: one
 * record, two read faces). A04's cloud-scope resolution order is enrollment
 * (the COMPOSITION judges registered tenantId === scope tenantId — this
 * port only states facts) > config personal.cloudOrigin > null. Endpoint
 * facts are credential-availability-agnostic: an expired hard deadline
 * refuses at the credentials seam BEFORE any wire, so this face stays a
 * plain routing fact; forget() removes it together with the enrollment. */
export interface OutboundEnrollmentEndpoint {
  readonly baseUrl: string;
  readonly tenantId: string;
}

/**
 * The durable outbound registry (03b persist/read/rotate/revoke). Writes
 * happen AFTER the corresponding remote operation succeeded — the local
 * transaction mirrors the remote fact, it never predicts it. Rotate on an
 * unregistered target is fail-closed (OUTBOUND_NOT_REGISTERED): silently
 * dropping the new key would lose track of a live credential. Forget is the
 * same action for operator-driven revocation (target blocked, delete here)
 * and transport-discovered death (typed auth refusal → composition evicts);
 * WHEN to forget is the composition's policy, the primitive is this port's.
 * Two read faces over the same row: `outboundCredentialOf` feeds the
 * initiator's credential source (three answers, expiry judged here on
 * floored time); `endpointFor` feeds enrollment-endpoint resolution
 * (facts only, never null-collapsed with credential death).
 */
export interface OutboundCredentialPort {
  recordOutboundCredential(input: OutboundCredentialRecordInput): Promise<OutboundTargetCredential>;
  rotateOutboundCredential(input: OutboundCredentialRotateInput): Promise<OutboundTargetCredential>;
  forgetOutboundCredential(targetScope: string): Promise<void>;
  outboundCredentialOf(targetScope: string): Promise<OutboundCredentialLookup | null>;
  endpointFor(targetScope: string): Promise<OutboundEnrollmentEndpoint | null>;
  /**
   * One-shot legacy migration (v8): rows written before sealing carry
   * plaintext in `device_key` and no keyring id. Seals each such row with
   * the ACTIVE host key (AAD = its targetScope), records provenance and an
   * audit row per row, and CAS-guards every write so two processes can race
   * safely. IDEMPOTENT: already-sealed rows are counted, never rewritten;
   * a crash mid-run leaves sealed rows sealed and the rest plaintext, so a
   * rerun converges. Nothing is deleted — the plaintext is replaced by the
   * authenticated ciphertext of the same secret.
   */
  sealLegacyOutboundCredentials(): Promise<OutboundSealMigrationResult>;
  /**
   * Keyring rotation window: re-seals every readable row under the ACTIVE
   * slot (AAD preserved). Rows already under the active key are skipped when
   * the sealer exposes the cheap gate. Per-row transactions + audit rows;
   * a partial run stays consistent because the keyring keeps the retired
   * slot readable until the host retires it, and a rerun finishes the rest.
   */
  resealOutboundCredentials(): Promise<OutboundResealResult>;
}

/**
 * Minimal neutral sealing capability for the outbound credential rows (P1
 * repair, 2026-10-18). Deliberately NOT a crypto implementation: the host
 * master-key ring (`SecretsAccess` / `SecretsBox`, AES-256-GCM with a
 * keyring) is injected from composition, so this package owns no key
 * material and offers no plaintext or dev-key fallback. The frozen
 * composition adapter wraps A02's `SecretsAccess` (see interfaces request):
 * `activeKeyId` reads `(await access.box()).activeKeyId`, the three other
 * members forward verbatim.
 *
 * Key ids are stable slot identifiers (sha256 prefix), never key material.
 * `aad` binds a ciphertext to its row (the targetScope), so a blob copied
 * between rows refuses to authenticate instead of silently naming the wrong
 * target. Sealer failures surface as typed `SecretsError` codes; this store
 * maps them to OUTBOUND_SECRETS_UNAVAILABLE / OUTBOUND_CREDENTIAL_UNSEALED
 * without echoing key material.
 */
export interface OutboundCredentialSealer {
  /** Slot id new seals land under; row provenance and rotation reporting. */
  activeKeyId(): Promise<string>;
  seal(plaintext: string, aad?: Uint8Array): Promise<string>;
  unseal(ciphertext: string, aad?: Uint8Array): Promise<string>;
  /** Cheap "already under the active key" gate; absent ⇒ re-seal every row. */
  sealedByActiveKey?(ciphertext: string, aad?: Uint8Array): Promise<boolean>;
}

export interface OutboundSealMigrationResult {
  /** Rows re-sealed from legacy plaintext this run. */
  sealed: number;
  /** Rows already carrying a sealed credential (no-op). */
  alreadySealed: number;
}

export interface OutboundResealResult {
  /** Rows re-sealed under the ACTIVE key this run. */
  resealed: number;
  /** Rows already authenticated by the active key (no-op). */
  alreadyActive: number;
}

/** Host-internal compare: never include keys or this snapshot in audit payloads. */
export function assertOutboundRotationSnapshot(
  input: OutboundCredentialRotateInput,
  current: OutboundTargetCredential
): void {
  const expected = input.expected;
  const fields = [
    'targetScope',
    'deviceKey',
    'generation',
    'expiresAt',
    'baseUrl',
    'targetTenantId',
    'learnedAt',
    'updatedAt'
  ] as const;
  if (
    !expected ||
    input.generation !== current.generation + 1 ||
    fields.some((field) => expected[field] !== current[field]) ||
    ['linkId', 'accountId', 'deviceId'].some(
      (field) =>
        expected.accountLink?.[field as keyof OutboundAccountLink] !==
        current.accountLink?.[field as keyof OutboundAccountLink]
    )
  ) {
    throw new DeviceTrustError('OUTBOUND_CREDENTIAL_CHANGED', 409);
  }
}
