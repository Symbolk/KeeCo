export const sandboxWorkspaceRoutePrefixes = ['/workspace'] as const;

export function isSandboxWorkspacePath(pathname: string): boolean {
  return sandboxWorkspaceRoutePrefixes.some(
    (prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`)
  );
}
