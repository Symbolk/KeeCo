import { useExternalAgents } from '../../shared/hooks/useExternalAgents';
import { useEffect, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useLocation, useMatches, useSearchParams } from 'react-router-dom';
import { useAuth } from '@keeco/shared/auth';
import { selfModelsApi } from '@keeco/shared/api';
import { setupStorageKey } from './modelSetup';
import { PersonalWelcomeFlow } from './PersonalWelcomeFlow';
export { ModelSetupWizard } from './ModelConnectionForm';

function readDismissed(key: string) {
  try {
    return Boolean(localStorage.getItem(key));
  } catch {
    return false;
  }
}

export default function ModelSetupGuide() {
  const { user, status } = useAuth();
  const matches = useMatches();
  const location = useLocation();
  const [params, setParams] = useSearchParams();
  // Configuration and authorization must remain reachable before a model is
  // authorized; otherwise the setup overlay blocks obtaining that first grant.
  if (
    location.pathname === '/welcome' ||
    location.pathname === '/settings' ||
    location.pathname === '/profile/connections' ||
    /^\/(?:tenant|admin|enterprise|device)(?:\/|$)/.test(location.pathname)
  )
    return null;
  const explicit = location.pathname === '/profile/model-access' && params.get('setup') === 'model';
  const appSurface = matches.some(
    (match) => (match.handle as { surface?: string } | undefined)?.surface === 'app'
  );
  if (
    status !== 'authenticated' ||
    !user?.tenantId ||
    (!appSurface && !explicit) ||
    user.passwordChangeRequired
  )
    return null;
  const key = setupStorageKey(user.id, user.tenantId);
  return (
    <SetupGate
      key={key}
      storageKey={key}
      tenantId={user.tenantId}
      explicit={explicit}
      onCloseExplicit={() => {
        const next = new URLSearchParams(params);
        next.delete('setup');
        setParams(next, { replace: true });
      }}
    />
  );
}

export function SetupGate({
  storageKey,
  explicit,
  onCloseExplicit
}: {
  storageKey: string;
  tenantId: string;
  explicit: boolean;
  onCloseExplicit: () => void;
}) {
  const [dismissed, setDismissed] = useState(() => readDismissed(storageKey));
  // Once opened, keep the guide mounted even while a successful write refreshes queries.
  const [started, setStarted] = useState(false);
  const enabled = !dismissed && !explicit;
  const external = useExternalAgents(enabled);
  const externalReady = external.data?.agents.some(
    (agent) => agent.installed && ['signed-in', 'configured'].includes(agent.authentication)
  );
  const models = useQuery({
    queryKey: ['modelSetup', storageKey, 'models'],
    queryFn: selfModelsApi.listExecution,
    enabled,
    retry: false
  });
  useEffect(() => {
    if (!enabled || !models.isSuccess || !external.settled || started) return;
    if (models.data.data.length === 0 && !externalReady) {
      setStarted(true);
    } else {
      // An existing authorized model completes first-use setup. Losing that
      // authorization later must not reopen onboarding over an existing chat.
      try {
        localStorage.setItem(storageKey, 'completed');
      } catch {
        /* In-memory completion still works. */
      }
      setDismissed(true);
    }
  }, [
    enabled,
    models.isSuccess,
    models.data,
    started,
    storageKey,
    external.settled,
    externalReady
  ]);
  const close = () => {
    try {
      localStorage.setItem(storageKey, 'dismissed');
    } catch {
      /* In-memory dismissal still works. */
    }
    setDismissed(true);
    setStarted(false);
    if (explicit) onCloseExplicit();
  };
  return explicit || started ? (
    <PersonalWelcomeFlow
      dialog
      signedIn
      storageKey={storageKey}
      modelState="empty"
      onDismiss={close}
      onStart={close}
    />
  ) : null;
}
