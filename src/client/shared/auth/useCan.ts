import { hasPermission, type Permission } from './rbac';
import { useCurrentUser } from './useCurrentUser';

export function useCan(perm: Permission): boolean {
  const user = useCurrentUser();
  if (!user) return false;
  return hasPermission(user.roles, perm);
}
