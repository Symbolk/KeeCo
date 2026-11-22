import type { AuthUser } from '@keeco/shared/auth/AuthContext';
import { authSubjectId } from '@keeco/shared/auth/subject';

export function fileNavigationOwner(user: AuthUser | null | undefined) {
  return user ? JSON.stringify([authSubjectId(user), user.tenantId, user.id]) : undefined;
}

/** Navigation hints only; directory contents and permissions always come from the file owner. */
const prefix = 'keeco:file-navigation:v1:';
const maxEntries = 500;
export function readFileExpansion(scope?: string): string[] {
  if (!scope) return [];
  try {
    const value: unknown = JSON.parse(sessionStorage.getItem(prefix + scope) ?? 'null');
    if (!Array.isArray(value) || value.length > maxEntries) return [];
    return [
      ...new Set(
        value.filter(
          (key): key is string => typeof key === 'string' && key.length > 0 && key.length <= 4096
        )
      )
    ];
  } catch {
    return [];
  }
}
export function writeFileExpansion(scope: string | undefined, keys: string[]) {
  if (!scope) return;
  try {
    sessionStorage.setItem(prefix + scope, JSON.stringify(keys.slice(0, maxEntries)));
  } catch {
    // Unavailable browser storage must not disable file navigation.
  }
}
