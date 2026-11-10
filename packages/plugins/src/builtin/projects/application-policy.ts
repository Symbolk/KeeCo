/** Project application settings intersect the original project/resource authority. */
export const PROJECT_APPLICATION_PERMISSIONS = [
  'projects.read',
  'projects.create',
  'projects.manage',
  'projects.files.read',
  'projects.files.write',
  'projects.execute',
  'projects.git'
] as const;
export type ProjectApplicationPermission = (typeof PROJECT_APPLICATION_PERMISSIONS)[number];
export interface ProjectApplicationPrincipal {
  readonly tenantId: string;
  readonly userId: string;
}
export interface ProjectApplicationGuard {
  /** Check the current permission when there is no resource task to guard. */
  assertPermission?(
    principal: ProjectApplicationPrincipal,
    permission: ProjectApplicationPermission
  ): Promise<void>;
  withPermissions<T>(
    principal: ProjectApplicationPrincipal,
    permissions: readonly ProjectApplicationPermission[],
    task: () => Promise<T>
  ): Promise<T>;
}
