import { useQuery } from '@tanstack/react-query';
import { appStoreApi } from '@keeco/shared/api/appStore';
import { useAuth } from '@keeco/shared/auth';

/** Advisory UI query only. A catalog outage must never gate navigation or execution. */
export function useAppStoreUpdates() {
  const { user, status } = useAuth();
  const owner =
    user?.kind === 'local-owner'
      ? `local-owner:${user.ownerId ?? ''}`
      : `account:${user?.accountId ?? ''}`;
  const enabled =
    status === 'authenticated' &&
    Boolean(user?.kind === 'local-owner' ? user.ownerId : user?.accountId);
  return useQuery({
    queryKey: ['app-store', owner, 'updates'],
    queryFn: ({ signal }) => appStoreApi.updates(signal),
    enabled,
    staleTime: 60_000,
    refetchInterval: 300_000,
    retry: false
  });
}
