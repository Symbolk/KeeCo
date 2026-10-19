import type {
  AuthorizationScope,
  AuthorizationReason,
  IdentityAuthorizationService
} from './authorization-service.js';
import type { DeviceAuthorizationPort } from './device-authorization.js';

/**
 * One-call device-subject authorization (EC-06a/I11 identity half, R06
 * explainable denials). A delegated run, connection route or session gate
 * that authenticates a DEVICE credential must still judge the request under
 * the account's owner user — the device channel adds no authority of its
 * own, so a sub-agent arriving over a device connection can never hold more
 * than its owner (I11: 拒绝超出父委托, here structurally: the only subject
 * this face will ever judge is the resolved owner).
 *
 * This face exists so composition sites (A01 routes, A04's delegation
 * facade) make ONE call instead of re-deriving the resolve→owner-map→judge
 * chain each time. Judgment itself is untouched: every decision is the
 * existing `IdentityAuthorizationService.authorize` verdict, re-read from
 * the directory on every call, with the credential facts attached for the
 * caller's own deadline math (R06: an expired or dying credential is a
 * typed, explainable deny — never a silent widening, and the credential's
 * own hard deadline rides along as `credentialExpiresAt`).
 *
 * Failure semantics follow the service contract: a broken authority throws
 * `AuthorizationUnavailableError` (a dependency failure is never a deny),
 * while every principled negative outcome is a typed deny.
 */
export type DeviceSubjectReason =
  | 'unknown_credential'
  | 'credential_blocked'
  | 'credential_expired'
  /** Valid credential on an account with no owner user row — no directory subject to judge. */
  | 'no_owner_user'
  | AuthorizationReason;

export interface DeviceSubjectDecision {
  allowed: boolean;
  reason: DeviceSubjectReason;
  /** Credential facts (present whenever the credential resolved a principal). */
  deviceId?: string;
  accountId?: string;
  generation?: number;
  /** The credential's own offline hard deadline, for the caller's R06 math. */
  credentialExpiresAt?: string | null;
}

export interface DeviceSubjectDeps {
  /** Cross-device authorization plane (credential → principal). */
  devices: DeviceAuthorizationPort;
  /** The single permission authority — verdicts are never computed here. */
  authorization: IdentityAuthorizationService;
}

export class DeviceSubjectAuthorizer {
  constructor(private readonly deps: DeviceSubjectDeps) {}

  /**
   * Judge `permission` in `scope` for the owner user behind the presented
   * device credential. Credential state is checked first: a dead, rotated,
   * blocked or expired credential is a typed deny before any directory read.
   */
  async authorize(input: {
    deviceKey: string;
    scope: AuthorizationScope;
    permission: string;
  }): Promise<DeviceSubjectDecision> {
    const principal = await this.deps.devices.resolveDevicePrincipal({
      deviceKey: input.deviceKey
    });
    if (!principal) {
      // Flat null from the port classifies via the optional explainer; a
      // port without one (or a credential that died between the two reads)
      // fails closed to the generic cause.
      const cause = await this.deps.devices.explainDeviceCredential?.({
        deviceKey: input.deviceKey
      });
      return { allowed: false, reason: cause ?? 'unknown_credential' };
    }
    const facts = {
      deviceId: principal.deviceId,
      accountId: principal.accountId,
      generation: principal.generation,
      credentialExpiresAt: principal.expiresAt
    };
    // An account without an owner user has no directory subject: an
    // explainable deny, not an exception and not a forged subject.
    if (!principal.ownerUserId) return { allowed: false, reason: 'no_owner_user', ...facts };
    const decision = await this.deps.authorization.authorize({
      subjectId: principal.ownerUserId,
      scope: input.scope,
      permission: input.permission
    });
    return { ...decision, ...facts };
  }
}
