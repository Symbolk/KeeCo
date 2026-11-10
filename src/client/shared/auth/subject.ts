import type { AuthUser } from './AuthContext';

/** Cache and UI lifecycle scope only; never a credential or a cloud account ID. */
export function authSubjectId(user: AuthUser | null | undefined): string | undefined {
  return user?.kind === 'local-owner' ? user.ownerId : user?.accountId;
}
