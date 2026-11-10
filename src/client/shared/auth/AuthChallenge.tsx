import { App } from '@keeco/components/basic';
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode
} from 'react';
import { useTranslation } from 'react-i18next';
import { useLocation, useNavigate } from 'react-router-dom';
import { clearSessionHint, onAuthChallenge, type AuthChallengeReason } from '../api/session';
import type { ResolvedThemeMode } from '../theme';
import { LOGIN_INTENT_QUERY } from './loginFlow';
import { LoginDialog } from './LoginDialog';
import { useAuth } from './useCurrentUser';

export interface AuthChallengeValue {
  loginOpen: boolean;
  requestLogin: (reason?: AuthChallengeReason | 'manual') => void;
  closeLogin: () => void;
}

const AuthChallengeContext = createContext<AuthChallengeValue | null>(null);

const inactiveAuthChallenge: AuthChallengeValue = {
  loginOpen: false,
  requestLogin: () => undefined,
  closeLogin: () => undefined
};

export function useAuthChallenge(): AuthChallengeValue {
  return useContext(AuthChallengeContext) ?? inactiveAuthChallenge;
}

export function AuthChallengeProvider({
  appearance = 'dark',
  children
}: {
  appearance?: ResolvedThemeMode;
  children: ReactNode;
}) {
  const { t } = useTranslation();
  const { modal } = App.useApp();
  const { user, status } = useAuth();
  const location = useLocation();
  const navigate = useNavigate();
  const [loginOpen, setLoginOpen] = useState(false);
  const expiryPromptOpen = useRef(false);
  const loginOpenRef = useRef(false);

  const closeLogin = useCallback(() => {
    loginOpenRef.current = false;
    setLoginOpen(false);
  }, []);

  const openLogin = useCallback(() => {
    loginOpenRef.current = true;
    setLoginOpen(true);
  }, []);

  const requestLogin = useCallback(
    (reason: AuthChallengeReason | 'manual' = 'manual') => {
      if (loginOpenRef.current || expiryPromptOpen.current) return;

      if (reason === 'expired') {
        expiryPromptOpen.current = true;
        clearSessionHint();
        modal.warning({
          title: t('auth.sessionExpired'),
          content: t('auth.sessionExpiredDescription'),
          okText: t('auth.sessionExpiredOk'),
          okButtonProps: { variant: 'solid' },
          centered: true,
          onOk: () => {
            expiryPromptOpen.current = false;
            openLogin();
          },
          afterClose: () => {
            expiryPromptOpen.current = false;
            if (!loginOpenRef.current) openLogin();
          }
        });
        return;
      }

      openLogin();
    },
    [modal, openLogin, t]
  );

  useEffect(() => onAuthChallenge((reason) => requestLogin(reason)), [requestLogin]);

  useEffect(() => {
    const params = new URLSearchParams(location.search);
    if (params.get(LOGIN_INTENT_QUERY) !== '1') return;
    requestLogin('manual');
    params.delete(LOGIN_INTENT_QUERY);
    const nextSearch = params.toString();
    navigate(
      {
        pathname: location.pathname,
        search: nextSearch ? `?${nextSearch}` : '',
        hash: location.hash
      },
      { replace: true }
    );
  }, [location.hash, location.pathname, location.search, navigate, requestLogin]);

  useEffect(() => {
    if (status === 'authenticated' && user) closeLogin();
  }, [closeLogin, status, user]);

  const value = useMemo(
    () => ({ loginOpen, requestLogin, closeLogin }),
    [closeLogin, loginOpen, requestLogin]
  );

  return (
    <AuthChallengeContext.Provider value={value}>
      {children}
      <LoginDialog appearance={appearance} open={loginOpen} onClose={closeLogin} />
    </AuthChallengeContext.Provider>
  );
}
