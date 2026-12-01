import { newEntityId } from '@keeco/ids';
import { newSessionToken, verifyPasswordDetailed } from './password.js';
import { hashSessionToken } from './store.js';
import { permissionOperationClass } from './operation-policy.js';
import { LoginThrottle } from './throttle.js';
import type { AccountAuthentication } from './account-authentication.js';

export type ManagementTenantKind = 'personal' | 'team' | 'organization';

export function managementTenantKind(value: string | undefined): ManagementTenantKind | undefined {
  return value === 'personal' || value === 'team' || value === 'organization' ? value : undefined;
}

export interface ManagementScope {
  userId: string;
  tenantId: string;
  name: string;
  roles: string[];
  /** Present for a tenant scope. The platform scope leaves this unset. */
  kind?: ManagementTenantKind;
}
export class ManagementSessionError extends Error {
  readonly statusCode: number;
  constructor(
    readonly code:
      'management_denied' | 'management_reauthentication_failed' | 'management_login_locked'
  ) {
    super(code);
    this.statusCode = code === 'management_login_locked' ? 429 : 403;
  }
}
export interface ManagementPrincipal<A> {
  authentication: A;
  session: { expiresAt: string };
}
export interface ManagementSessionRecord {
  id: string;
  userId: string;
  tenantId: string;
  expiresAt: string;
}
export type VerifiedManagementScope = ManagementScope & {
  expiresAt: string;
  credentialReference: string;
};

/** Storage rechecks the live source and credential version inside the write transaction.
 * Issuance/revocation and their audit records must commit together. */
export interface ManagementSessionStore<A> {
  credential(source: A): Promise<{ version: string; passwordHash: string | null } | null>;
  create(input: {
    id: string;
    source: A;
    scope: ManagementScope;
    tokenHash: string;
    credentialVersion: string;
    expiresAt: string;
  }): Promise<void>;
  find(
    selector: { tokenHash: string } | { reference: string },
    source: A
  ): Promise<ManagementSessionRecord | null>;
  revoke(tokenHash: string, source: A): Promise<void>;
}
/** Authentication policy supplies facts; database choice never grants a role. */
export interface ManagementAuthority<A> {
  subjectKey(source: A): string;
  scopes(source: A): Promise<(ManagementScope & { permissions: readonly string[] })[]>;
  permits(scope: ManagementScope, permission: string): Promise<boolean>;
}

/** One credential lifecycle for account and trusted-host authentication. */
export class ManagementSessionService<A = AccountAuthentication> {
  private readonly throttle = new LoginThrottle({ maxAttempts: 5, lockoutMs: 900_000 });
  constructor(
    private readonly store: ManagementSessionStore<A>,
    private readonly authority: ManagementAuthority<A>
  ) {}

  async scopes(principal: { authentication: A }): Promise<ManagementScope[]> {
    if (!(await this.store.credential(principal.authentication))) return [];
    return (await this.authority.scopes(principal.authentication))
      .filter((item) =>
        item.permissions.some((code) => permissionOperationClass(code) === 'management')
      )
      .map(({ permissions: _permissions, ...scope }) => scope);
  }
  async issue(principal: ManagementPrincipal<A>, tenantId: string, password?: string) {
    const source = principal.authentication;
    const key = this.authority.subjectKey(source);
    if (password !== undefined && this.throttle.status(key).locked)
      throw new ManagementSessionError('management_login_locked');
    const scope = (await this.scopes(principal)).find((item) => item.tenantId === tenantId);
    const credential = await this.store.credential(source);
    if (!scope || !credential) throw new ManagementSessionError('management_denied');
    if (
      password !== undefined &&
      (!credential.passwordHash ||
        !(await verifyPasswordDetailed(password, credential.passwordHash)))
    ) {
      this.throttle.recordFailure(key);
      throw new ManagementSessionError('management_reauthentication_failed');
    }
    const deadline = Math.min(Date.now() + 15 * 60_000, Date.parse(principal.session.expiresAt));
    if (!Number.isFinite(deadline) || deadline <= Date.now())
      throw new ManagementSessionError('management_denied');
    const token = `mgs_${newSessionToken()}`;
    const expiresAt = new Date(deadline).toISOString();
    await this.store.create({
      id: newEntityId(),
      source,
      scope,
      tokenHash: hashSessionToken(token),
      credentialVersion: credential.version,
      expiresAt
    });
    this.throttle.reset(key);
    return { token, expiresAt, scope };
  }
  async resolve(
    token: string,
    principal: ManagementPrincipal<A>
  ): Promise<VerifiedManagementScope | null> {
    if (!token.startsWith('mgs_')) return null;
    const scope = await this.resolveStored(
      { tokenHash: hashSessionToken(token) },
      principal.authentication
    );
    if (!scope) await this.revoke(token, principal);
    return scope;
  }
  async resolveReference(
    reference: string,
    authentication: A
  ): Promise<VerifiedManagementScope | null> {
    return this.resolveStored({ reference }, authentication);
  }
  private async resolveStored(
    selector: { tokenHash: string } | { reference: string },
    source: A
  ): Promise<VerifiedManagementScope | null> {
    const row = await this.store.find(selector, source);
    if (
      !row ||
      !Number.isFinite(Date.parse(row.expiresAt)) ||
      Date.parse(row.expiresAt) <= Date.now()
    )
      return null;
    const scope = (await this.scopes({ authentication: source })).find(
      (item) => item.userId === row.userId && item.tenantId === row.tenantId
    );
    return scope ? { ...scope, expiresAt: row.expiresAt, credentialReference: row.id } : null;
  }
  permits(scope: ManagementScope, permission: string): Promise<boolean> {
    return this.authority.permits(scope, permission);
  }
  revoke(token: string, principal: ManagementPrincipal<A>): Promise<void> {
    return this.store.revoke(hashSessionToken(token), principal.authentication);
  }
}
