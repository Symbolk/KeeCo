import { useQuery } from '@tanstack/react-query';
import { useNavigate } from 'react-router-dom';
import { useAuth, useAuthChallenge } from '@keeco/shared/auth';
import { selfModelsApi } from '@keeco/shared/api';
import { PersonalWelcomeFlow } from './PersonalWelcomeFlow';
import { setupStorageKey } from './modelSetup';

/** A real, revisitable entry; guests can explore, but model writes still require login. */
export default function WelcomePage() {
  const { user, status } = useAuth();
  const { requestLogin } = useAuthChallenge();
  const navigate = useNavigate();
  const signedIn = status === 'authenticated';
  const storageKey = user?.tenantId ? setupStorageKey(user.id, user.tenantId) : 'welcome-guest';
  const models = useQuery({
    queryKey: ['modelSetup', storageKey, 'models'],
    queryFn: selfModelsApi.listExecution,
    enabled: signedIn,
    retry: false
  });
  const finish = () => {
    if (signedIn) {
      try {
        localStorage.setItem(storageKey, 'dismissed');
      } catch {
        /* Browser storage is optional. */
      }
    }
    navigate('/');
  };
  return (
    <PersonalWelcomeFlow
      key={storageKey}
      storageKey={storageKey}
      signedIn={signedIn && !user?.passwordChangeRequired}
      modelState={
        !signedIn
          ? 'empty'
          : models.isPending
            ? 'loading'
            : models.isError
              ? 'error'
              : models.data.data.length
                ? 'available'
                : 'empty'
      }
      onRetryModels={() => {
        void models.refetch();
      }}
      onDismiss={() => finish()}
      onStart={finish}
      onSignIn={() => requestLogin('manual')}
    />
  );
}
