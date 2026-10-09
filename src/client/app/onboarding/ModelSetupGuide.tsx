import { useEffect, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useLocation, useMatches, useSearchParams } from 'react-router-dom';
import { useAuth } from '@tlaic/shared/auth';
import { authApi, selfModelsApi } from '@tlaic/shared/api';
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
  if (location.pathname === '/welcome') return null;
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
  tenantId,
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
  const models = useQuery({
    queryKey: ['modelSetup', storageKey, 'models'],
    queryFn: selfModelsApi.listExecution,
    enabled,
    retry: false
  });
  const contexts = useQuery({
    queryKey: ['modelSetup', storageKey, 'contexts'],
    queryFn: authApi.workContexts,
    enabled,
    retry: false
  });
  const personal = contexts.data?.contexts.some(
    (context) =>
      context.tenantId === tenantId && context.kind === 'personal' && context.state === 'active'
  );
  useEffect(() => {
    if (enabled && personal && models.isSuccess && models.data.data.length === 0) setStarted(true);
  }, [enabled, personal, models.isSuccess, models.data]);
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
