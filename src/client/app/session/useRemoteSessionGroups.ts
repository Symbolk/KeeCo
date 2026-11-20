import { authSubjectId } from '@keeco/shared/auth/subject';
import { useEffect } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useAuth } from '@keeco/shared/auth';
import { apiCommand } from '../../shared/api';
import { useHostFeature } from '../../shared/host/useHostFeature';

export type RemoteSessionGroup = {
  deviceId: string;
  pairingId: string;
  label: string;
  state: string;
  sessions: { id: string; title: string; pairingId?: string; grantId: string; actions: string[] }[];
};

/** The same authorized directory backs the home filter and session navigation. */
export function useRemoteSessionGroups(refresh = 0, kee = false) {
  const { user, status } = useAuth();
  const supported = useHostFeature('lanSessions');
  const enabled = supported && status === 'authenticated';
  const query = useQuery({
    queryKey: [
      kee ? 'kee-remote-sessions' : 'peer-session-navigation',
      authSubjectId(user) ?? `${user?.tenantId}:${user?.id}`
    ],
    queryFn: () =>
      apiCommand<{ groups: RemoteSessionGroup[] }>(
        '/api/v1/connectors/devices/lan/sessions-list',
        kee ? { kee: true } : {}
      ),
    staleTime: 15000,
    refetchInterval: 15000,
    retry: false,
    enabled
  });
  // The caller's refresh counter must stay out of the query key: a fresh key
  // has no cached data, so every tab refocus would flash the pending row over
  // an already rendered list. Keep the key stable and refetch in the
  // background instead; previous data stays on screen until new data lands.
  const refetch = query.refetch;
  useEffect(() => {
    if (!refresh || !enabled) return;
    void refetch();
  }, [refresh, enabled, refetch]);
  return { ...query, enabled };
}
