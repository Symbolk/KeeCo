import { Alert, Button, Form, Input, Result } from '@keeco/components/basic';
import { useEffect, useRef, useState } from 'react';
import { useLocation, useNavigate, useParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { authApi, localizedApiErrorMessage, type LoginCandidate } from '../api';
import { BrandLoading } from '@keeco/components/basic/BrandLoading';
import { useAuth } from './useCurrentUser';
import {
  clearOAuthCallbackQuery,
  clearOAuthAttempt,
  readOAuthAttempt,
  resolveOAuthCallbackProvider,
  type OAuthProvider
} from './authProcessing';
import {
  LOGIN_CONTINUE_PATH,
  feishuTenantKeyFromLoginError,
  loginIntentPath,
  loginLandingPath,
  preferredLoginCandidate,
  setLoginTransitionState,
  storeLoginContexts,
  syncRememberedEmail
} from './loginFlow';

interface PasswordProcessingState {
  kind: 'password';
  email: string;
  remember: boolean;
  candidates: LoginCandidate[];
}

type ProcessingState = PasswordProcessingState | null;

interface AuthProcessingStatusProps {
  error: string | null;
  processingLabel: string;
  failedTitle: string;
  backLabel: string;
  onBack: () => void;
}

export function AuthProcessingPage() {
  const { t } = useTranslation();
  const { activateLogin, completeExternalLogin } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const params = useParams<{ provider?: string }>();
  const provider = resolveOAuthCallbackProvider(
    params.provider,
    new URLSearchParams(location.search).get('provider')
  );
  const started = useRef(false);
  const [error, setError] = useState<string | null>(null);
  const [flowToken, setFlowToken] = useState<string | null>(null);

  useEffect(() => {
    if (started.current) return;
    started.current = true;

    const fail = (reason: unknown, fallbackKey: string) => {
      const tenantKey = feishuTenantKeyFromLoginError(reason);
      const message = localizedApiErrorMessage(reason, t, t(fallbackKey));
      setError(`${message}${tenantKey ? `（Tenant Key: ${tenantKey}）` : ''}`);
    };

    const completePassword = async (state: PasswordProcessingState) => {
      const { candidates } = state;
      const candidate = preferredLoginCandidate(candidates);
      if (!candidate) throw new Error('login returned no activation candidate');
      storeLoginContexts(candidates);
      const result = await activateLogin(candidate.surface, candidate.tenantId);
      syncRememberedEmail(state.email, state.remember);
      if (result.passwordChangeRequired) {
        setLoginTransitionState({
          mode: 'password',
          tenantId: result.tenantId ?? candidate.tenantId,
          email: state.email,
          surface: result.activeSurface ?? candidate.surface
        });
        navigate(LOGIN_CONTINUE_PATH, { replace: true });
        return;
      }
      window.location.replace(loginLandingPath());
    };

    const completeOAuth = async (provider: OAuthProvider) => {
      const query = new URLSearchParams(location.search);
      const authCode = query.get('authCode') || query.get('code') || '';
      const returnedState = query.get('state') || '';
      clearOAuthCallbackQuery();
      const attempt = readOAuthAttempt(provider, returnedState);
      if (!authCode || !attempt) {
        throw new Error('oauth_state_invalid');
      }
      const result =
        provider === 'feishu'
          ? await authApi.feishuCallback({
              authCode,
              state: returnedState,
              rememberMe: attempt.remember
            })
          : provider === 'wecom'
            ? await authApi.wecomCallback({ authCode, rememberMe: attempt.remember })
            : await authApi.dingtalkCallback({ authCode, rememberMe: attempt.remember });
      clearOAuthAttempt(provider);
      if (result.bindingRequired && result.flowToken) {
        setFlowToken(result.flowToken);
        return;
      }
      await completeExternalLogin(result);
      if (result.passwordChangeRequired) {
        setLoginTransitionState({
          mode: 'password',
          tenantId: result.tenantId ?? '',
          email: '',
          surface: result.activeSurface ?? 'app'
        });
        navigate(LOGIN_CONTINUE_PATH, { replace: true });
        return;
      }
      window.location.replace(loginLandingPath());
    };

    const state = location.state as ProcessingState;
    if (state?.kind === 'password') {
      void completePassword(state).catch((reason) => fail(reason, 'auth.passwordIncorrect'));
      return;
    }
    if (provider) {
      void completeOAuth(provider).catch((reason) => {
        if (reason instanceof Error && reason.message === 'oauth_state_invalid') {
          setError(t('auth.oauthStateInvalid'));
          return;
        }
        fail(
          reason,
          provider === 'feishu'
            ? 'auth.feishuLoginFailed'
            : provider === 'wecom'
              ? 'auth.wecomLoginFailed'
              : 'auth.dingtalkLoginFailed'
        );
      });
      return;
    }
    setError(t('auth.oauthStateInvalid'));
  }, [
    activateLogin,
    completeExternalLogin,
    location.search,
    location.state,
    navigate,
    params.provider,
    provider,
    t
  ]);

  const backToLogin = () => navigate(loginIntentPath(), { replace: true });

  if (flowToken)
    return (
      <FeishuAccountChoice
        flowToken={flowToken}
        onComplete={async (result) => {
          await completeExternalLogin(result);
          window.location.replace(loginLandingPath());
        }}
        onBack={backToLogin}
      />
    );

  return (
    <AuthProcessingStatus
      error={error}
      processingLabel={t('auth.processingIdentity')}
      failedTitle={t('auth.processingFailed')}
      backLabel={t('auth.backToLogin')}
      onBack={backToLogin}
    />
  );
}

export function FeishuAccountChoice({
  flowToken,
  onComplete,
  onBack
}: {
  flowToken: string;
  onComplete: (result: import('../api').LoginResponse) => Promise<void>;
  onBack: () => void;
}) {
  const { t } = useTranslation();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [confirmRegistration, setConfirmRegistration] = useState(false);
  const complete = async (credentials?: { email: string; password: string }) => {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      const result = await authApi.feishuComplete(
        credentials
          ? { action: 'bind', flowToken, ...credentials }
          : { action: 'register', flowToken, confirm: true }
      );
      await onComplete(result);
    } catch (reason) {
      setError(
        localizedApiErrorMessage(reason, t, '暂时无法完成账号关联，请重试或重新发起飞书登录。')
      );
    } finally {
      setBusy(false);
    }
  };
  return (
    <main className="tm-auth-processing-screen" aria-live="polite">
      <Result
        status="info"
        title="关联你的 KeeCo 账号"
        subTitle="飞书身份已验证。已有账号请先验证账号密码，保留原有资料和权限。"
        extra={
          <Form
            layout="vertical"
            onFinish={(values: { email: string; password: string }) => void complete(values)}
          >
            {error && <Alert type="error" message={error} />}
            {confirmRegistration ? (
              <>
                <p>
                  注册将创建一个新的个人账号，不会关联已有账号或企业成员。确认你尚无需要关联的账号后继续。
                </p>
                <Button type="primary" loading={busy} onClick={() => void complete()}>
                  确认注册新账号
                </Button>
                <Button type="text" disabled={busy} onClick={() => setConfirmRegistration(false)}>
                  返回关联已有账号
                </Button>
              </>
            ) : (
              <>
                <Form.Item
                  name="email"
                  label="已有账号邮箱"
                  rules={[{ required: true, type: 'email' }]}
                >
                  <Input autoComplete="username" />
                </Form.Item>
                <Form.Item name="password" label="账号密码" rules={[{ required: true }]}>
                  <Input.Password autoComplete="current-password" />
                </Form.Item>
                <Button type="primary" htmlType="submit" loading={busy}>
                  验证并关联已有账号
                </Button>
                <Button type="text" disabled={busy} onClick={() => setConfirmRegistration(true)}>
                  我没有账号，注册新账号
                </Button>
              </>
            )}
            <Button type="text" disabled={busy} onClick={onBack}>
              返回登录
            </Button>
          </Form>
        }
      />
    </main>
  );
}

export function AuthProcessingStatus({
  error,
  processingLabel,
  failedTitle,
  backLabel,
  onBack
}: AuthProcessingStatusProps) {
  if (!error) {
    return <BrandLoading tip={processingLabel} />;
  }

  return (
    <main className="tm-auth-processing-screen" aria-live="polite">
      <Result
        status="error"
        title={failedTitle}
        subTitle={error}
        extra={
          <Button type="primary" onClick={onBack}>
            {backLabel}
          </Button>
        }
      />
    </main>
  );
}
