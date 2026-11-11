import type { LocalOwner } from './local-owner-store.js';
import type { ManagementAuthority, ManagementScope } from './management-sessions.js';
import { ROLE_PERMISSION_GRANTS } from './role-directory.js';

/** Trusted authentication facts, never parsed from request parameters. */
export interface LocalManagementAuthentication {
  ownerId: string;
  userId: string;
  tenantId: string;
  sessionId: string;
  sourceTokenHash: string;
}

/** Host policy is independent of storage. Ownership never grants access to another installation. */
export class LocalOwnerManagementAuthority implements ManagementAuthority<LocalManagementAuthentication> {
  constructor(
    private readonly currentOwner: () => Promise<LocalOwner | null>,
    private readonly organizations: () => Promise<{ id: string; name: string }[]> = async () => []
  ) {}
  subjectKey(source: LocalManagementAuthentication) {
    return source.ownerId;
  }
  async scopes(source: LocalManagementAuthentication) {
    const owner = await this.currentOwner();
    if (
      !owner ||
      owner.ownerId !== source.ownerId ||
      owner.userId !== source.userId ||
      owner.tenantId !== source.tenantId
    )
      return [];
    return [
      {
        tenantId: owner.tenantId,
        userId: owner.userId,
        name: owner.deviceName,
        roles: ['tenant_admin'],
        permissions: ROLE_PERMISSION_GRANTS.tenant_admin!
      },
      ...(await this.organizations()).map((tenant) => ({
        tenantId: tenant.id,
        userId: owner.userId,
        name: tenant.name,
        roles: ['tenant_admin'],
        permissions: ROLE_PERMISSION_GRANTS.tenant_admin!
      })),
      {
        tenantId: '',
        userId: owner.userId,
        name: '平台管理',
        roles: ['system_admin'],
        permissions: ROLE_PERMISSION_GRANTS.system_admin!
      }
    ];
  }
  async permits(scope: ManagementScope, permission: string) {
    const owner = await this.currentOwner();
    if (
      !owner ||
      owner.userId !== scope.userId ||
      (scope.tenantId !== '' &&
        scope.tenantId !== owner.tenantId &&
        !(await this.organizations()).some((tenant) => tenant.id === scope.tenantId))
    )
      return false;
    return ROLE_PERMISSION_GRANTS[
      scope.tenantId === '' ? 'system_admin' : 'tenant_admin'
    ]!.includes(permission);
  }
}
