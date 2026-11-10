import type { RoleCode } from '../domain';
import { readHostBridge } from '../host/hostBridge';
import { hasPermission, type Permission } from '../auth/rbac';
import { menuApplications, menuApplicationsForScope } from './registry';
import type {
  ApplicationPage,
  DesktopMenuApplication,
  ManagementScope,
  MenuAccessContext
} from './types';

/**
 * 权限聚合从叶子页面向上计算（设计方案 §4）：
 * 页面 = 入口权限（any-of）∧ 页面权限（any-of）；大菜单 ≥1 可访问页面；
 * 功能组 ≥1 可访问大菜单。权限数据只做入口可见性，后端仍是最终授权。
 */

function holdsAny(roles: string[], permissions?: string[]): boolean {
  if (!permissions || permissions.length === 0) return true;
  return permissions.some((permission) =>
    hasPermission(roles as RoleCode[], permission as Permission)
  );
}

export function pagesForHost(application: DesktopMenuApplication): ApplicationPage[] {
  return application.pages.filter((page) => !page.webOnly || !readHostBridge());
}

export function isPageAccessible(
  page: ApplicationPage,
  application: DesktopMenuApplication,
  context: MenuAccessContext
): boolean {
  if (page.webOnly && readHostBridge()) return false;
  if (application.scope !== 'personal' && context.managementEnabled !== true) return false;
  if (!context.signedIn) return false;
  if (application.scope !== 'personal' && context.managementScopes) {
    return context.managementScopes.some(
      (scope) =>
        (application.scope === 'platform' ? scope.tenantId === '' : scope.tenantId !== '') &&
        isPageAccessible(page, application, {
          ...context,
          managementScopes: undefined,
          tenantId: scope.tenantId,
          roles: scope.roles
        })
    );
  }
  if (application.requiresTenant && !context.tenantId) return false;
  if (!holdsAny(context.roles, application.entrancePermissions)) return false;
  return holdsAny(context.roles, page.permissions);
}

/** 应用内可访问小菜单，保持注册顺序（左侧菜单顺序）。 */
export function visiblePages(
  application: DesktopMenuApplication,
  context: MenuAccessContext
): ApplicationPage[] {
  return application.pages.filter((page) => isPageAccessible(page, application, context));
}

/** 有 ≥1 个可访问页面的大菜单应用，保持注册顺序。 */
export function visibleApplications(
  applications: DesktopMenuApplication[],
  context: MenuAccessContext
): DesktopMenuApplication[] {
  return applications.filter((application) => visiblePages(application, context).length > 0);
}

export function visibleApplicationsForScope(
  scope: ManagementScope,
  context: MenuAccessContext
): DesktopMenuApplication[] {
  return visibleApplications(menuApplicationsForScope(scope), context);
}

/** 全部可访问的管理端应用（平台 → 控制台 → 个人顺序）。 */
export function visibleManagementApplications(
  context: MenuAccessContext
): DesktopMenuApplication[] {
  return menuApplications.filter((application) => visiblePages(application, context).length > 0);
}

/** 应用打开时的默认落点：第一个可访问页面（§4 规则 5 的“第一个可访问页面”）。 */
export function firstAccessiblePage(
  application: DesktopMenuApplication,
  context: MenuAccessContext
): ApplicationPage | null {
  return visiblePages(application, context)[0] ?? null;
}
