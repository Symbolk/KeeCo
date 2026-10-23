import { interfaceCopy, useInterfaceLanguage } from '@keeco/shared/interfaceCopy';
import { PrimaryActionButton } from '@keeco/components/basic';
import { App, Button, Form, Input, Spin, Tag, type FormInstance } from '@keeco/components/basic';
import {
  Building2,
  CheckCircle2,
  KeyRound,
  Lock,
  LogOut,
  Network,
  ShieldCheck
} from 'lucide-react';
import { useEffect, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router-dom';
import { authApi, localizedApiErrorMessage } from '../api';
import { resolveBrandingAsset, useBranding } from '../branding';
import {
  clearLoginTransitionState,
  loginIntentPath,
  loginLandingPath,
  preferredLoginCandidate,
  readLoginTransitionState,
  setLoginTransitionState,
  syncRememberedEmail,
  type LoginTransitionState
} from './loginFlow';
import { useAuth } from './useCurrentUser';

interface PasswordChangeForm {
  currentPassword?: string;
  newPassword: string;
  confirmPassword: string;
}

type TransitionIntroMode = 'default' | 'password';

export function LoginTransitionPage() {
  const interfaceLanguage = useInterfaceLanguage();
  void interfaceLanguage;
  const { message, modal } = App.useApp();
  const { t } = useTranslation();
  const { profile: branding } = useBranding();
  const navigate = useNavigate();
  const { activateLogin, logout, refreshUser, status, user } = useAuth();
  const [form] = Form.useForm<PasswordChangeForm>();
  const [transition, setTransition] = useState<LoginTransitionState | null>(() =>
    readLoginTransitionState()
  );
  const [passwordSubmitting, setPasswordSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [autoActivating, setAutoActivating] = useState(false);

  const selectionState = transition?.mode === 'selection' ? transition : null;
  const passwordState = transition?.mode === 'password' ? transition : null;
  const needsPasswordChange = Boolean(passwordState || user?.passwordChangeRequired);
  const hasKnownCurrentPassword = Boolean(passwordState?.currentPassword);
  const isMissingPasswordSession = needsPasswordChange && status === 'unauthenticated';
  const showPasswordGuidance = needsPasswordChange && !isMissingPasswordSession;
  const introMode: TransitionIntroMode = showPasswordGuidance ? 'password' : 'default';

  useEffect(() => {
    if (!transition && status === 'authenticated' && user && !user.passwordChangeRequired) {
      window.location.replace(loginLandingPath(user.roles));
    }
  }, [status, transition, user]);

  useEffect(() => {
    if (!selectionState || autoActivating) return;
    const candidate = preferredLoginCandidate(selectionState.candidates);
    if (!candidate) {
      window.location.replace(loginLandingPath());
      return;
    }
    setAutoActivating(true);
    void (async () => {
      try {
        const result = await activateLogin(candidate.surface, candidate.tenantId);
        syncRememberedEmail(selectionState.email, selectionState.remember);
        if (result.passwordChangeRequired) {
          const nextState = {
            mode: 'password' as const,
            tenantId: candidate.tenantId,
            email: selectionState.email,
            surface: result.activeSurface ?? candidate.surface
          };
          setLoginTransitionState(nextState);
          setTransition(readLoginTransitionState());
          form.resetFields();
          return;
        }
        clearLoginTransitionState();
        window.location.replace(loginLandingPath());
      } catch {
        window.location.replace(loginLandingPath());
      }
    })();
  }, [activateLogin, autoActivating, form, selectionState]);

  const fail = (err: unknown, fallback: string) => {
    const nextError = localizedApiErrorMessage(err, t, fallback);
    setError(nextError);
    message.error(nextError);
  };

  const handlePasswordChange = async () => {
    const values = await form.validateFields();
    const currentPassword = passwordState?.currentPassword ?? values.currentPassword ?? '';
    if (!currentPassword) {
      message.error(t('auth.currentPasswordRequired'));
      return;
    }

    setError(null);
    setPasswordSubmitting(true);
    try {
      await authApi.changePassword({
        currentPassword: currentPassword,
        newPassword: values.newPassword
      });
      clearLoginTransitionState();
      setTransition(null);
      const refreshedUser = await refreshUser();
      message.success(t('auth.changePasswordSuccess'));
      window.location.replace(loginLandingPath(refreshedUser?.roles ?? []));
    } catch (err) {
      fail(err, t('auth.changePasswordFailed'));
    } finally {
      setPasswordSubmitting(false);
    }
  };

  const backToLogin = () => {
    modal.confirm({
      title: interfaceCopy('退出当前登录并返回？'),
      content: '返回后需要重新登录。',
      okText: interfaceCopy('退出登录'),
      cancelText: interfaceCopy('取消'),
      okButtonProps: { danger: true },
      onOk: () => {
        clearLoginTransitionState();
        logout();
        navigate(loginIntentPath(), { replace: true });
      }
    });
  };

  const renderPanel = () => {
    if ((status === 'loading' || autoActivating || selectionState) && !passwordState) {
      return <LoadingPanel t={t} />;
    }

    if (needsPasswordChange && !isMissingPasswordSession) {
      return (
        <PasswordPanel
          form={form}
          hasKnownCurrentPassword={hasKnownCurrentPassword}
          submitting={passwordSubmitting}
          onSubmit={() => void handlePasswordChange()}
          onCancel={backToLogin}
          t={t}
        />
      );
    }

    return <ExpiredPanel onBack={backToLogin} t={t} />;
  };

  return (
    <div className="tm-transition-screen">
      <header className="tm-transition-header">
        <div className="tm-transition-brand" aria-label={branding.productName}>
          <img src={resolveBrandingAsset(branding, 'logo')} alt={branding.productName} />
        </div>
      </header>

      <main className="tm-transition-stage">
        <TransitionIntroduction mode={introMode} t={t} />

        <section className="tm-transition-card" aria-live="polite">
          <div className="tm-transition-card-head">
            <ShieldCheck size={18} aria-hidden="true" />
            <span>{t('auth.transitionCardTitle')}</span>
          </div>
          {error && <div className="tm-transition-error">{error}</div>}
          {renderPanel()}
        </section>
      </main>
    </div>
  );
}

function TransitionIntroduction({
  mode,
  t
}: {
  mode: TransitionIntroMode;
  t: (key: string) => string;
}) {
  const interfaceLanguage = useInterfaceLanguage();
  void interfaceLanguage;
  if (mode === 'password') {
    return (
      <section className="tm-transition-copy">
        <Tag className="tm-transition-eyebrow">
          <ShieldCheck size={15} />
          {t('auth.passwordIntroEyebrow')}
        </Tag>
        <h1>
          <span>{t('auth.passwordIntroTitleLead')}</span>
          <span>{t('auth.passwordIntroTitleTrail')}</span>
        </h1>
        <p>{t('auth.passwordIntroSubtitle')}</p>
        <div className="tm-transition-guidance">
          <strong>{t('auth.passwordGuidanceTitle')}</strong>
          <div className="tm-transition-checks" aria-label={t('auth.passwordGuidanceTitle')}>
            <StepItem icon={<KeyRound size={18} />} label={t('auth.passwordGuidanceLength')} />
            <StepItem icon={<ShieldCheck size={18} />} label={t('auth.passwordGuidanceGuessing')} />
            <StepItem icon={<Lock size={18} />} label={t('auth.passwordGuidanceUnique')} />
          </div>
        </div>
      </section>
    );
  }

  return (
    <section className="tm-transition-copy">
      <Tag className="tm-transition-eyebrow">
        <ShieldCheck size={15} />
        {t('auth.transitionEyebrow')}
      </Tag>
      <h1>
        <span>{t('auth.transitionHeroTitleLead')}</span>
        <span>{t('auth.transitionHeroTitleTrail')}</span>
      </h1>
      <p>{t('auth.transitionHeroSubtitle')}</p>
      <div className="tm-transition-checks" aria-label={t('auth.transitionStatusLabel')}>
        <StepItem icon={<CheckCircle2 size={18} />} label={t('auth.transitionStepIdentity')} />
        <StepItem icon={<Building2 size={18} />} label={t('auth.transitionStepTenant')} />
        <StepItem icon={<Network size={18} />} label={t('auth.transitionStepAccess')} />
      </div>
    </section>
  );
}

function PasswordPanel({
  form,
  hasKnownCurrentPassword,
  submitting,
  onSubmit,
  onCancel,
  t
}: {
  form: FormInstance<PasswordChangeForm>;
  hasKnownCurrentPassword: boolean;
  submitting: boolean;
  onSubmit: () => void;
  onCancel: () => void;
  t: (key: string) => string;
}) {
  const interfaceLanguage = useInterfaceLanguage();
  void interfaceLanguage;
  return (
    <div className="tm-transition-panel">
      <div className="tm-transition-panel-title">
        <KeyRound size={24} />
        <span>
          <strong>{t('auth.changePasswordTitle')}</strong>
          <em>{t('auth.changePasswordDescription')}</em>
        </span>
      </div>

      <Form<PasswordChangeForm>
        form={form}
        layout="vertical"
        requiredMark={false}
        className="tm-transition-password-form"
        onFinish={onSubmit}
      >
        {!hasKnownCurrentPassword && (
          <Form.Item
            label={t('auth.currentPassword')}
            name="currentPassword"
            rules={[{ required: true, message: t('auth.currentPasswordRequired') }]}
          >
            <Input.Password prefix={<Lock size={17} />} autoComplete="current-password" />
          </Form.Item>
        )}
        <Form.Item
          label={t('auth.newPassword')}
          name="newPassword"
          rules={[
            { required: true, message: t('auth.newPasswordRequired') },
            { min: 8, message: t('auth.newPasswordMin') }
          ]}
        >
          <Input.Password prefix={<KeyRound size={17} />} autoComplete="new-password" />
        </Form.Item>
        <Form.Item
          label={t('auth.confirmPassword')}
          name="confirmPassword"
          dependencies={['newPassword']}
          rules={[
            { required: true, message: t('auth.confirmPasswordRequired') },
            ({ getFieldValue }) => ({
              validator(_, value) {
                if (!value || getFieldValue('newPassword') === value) {
                  return Promise.resolve();
                }
                return Promise.reject(new Error(t('auth.confirmPasswordMismatch')));
              }
            })
          ]}
        >
          <Input.Password prefix={<ShieldCheck size={17} />} autoComplete="new-password" />
        </Form.Item>

        <div className="tm-transition-actions">
          <Button icon={<LogOut size={16} />} onClick={onCancel}>
            {t('auth.changePasswordCancel')}
          </Button>
          <Button type="primary" htmlType="submit" loading={submitting}>
            {t('auth.changePasswordOk')}
          </Button>
        </div>
      </Form>
    </div>
  );
}

function ExpiredPanel({ onBack, t }: { onBack: () => void; t: (key: string) => string }) {
  const interfaceLanguage = useInterfaceLanguage();
  void interfaceLanguage;
  return (
    <div className="tm-transition-panel">
      <div className="tm-transition-panel-title">
        <Lock size={24} />
        <span>
          <strong>{t('auth.transitionExpiredTitle')}</strong>
          <em>{t('auth.transitionExpiredDescription')}</em>
        </span>
      </div>
      <PrimaryActionButton block onClick={onBack}>
        {t('auth.transitionBackToLogin')}
      </PrimaryActionButton>
    </div>
  );
}

function LoadingPanel({ t }: { t: (key: string) => string }) {
  const interfaceLanguage = useInterfaceLanguage();
  void interfaceLanguage;
  return (
    <div className="tm-transition-panel tm-transition-loading">
      <Spin />
      <span>{t('auth.signingIn')}</span>
    </div>
  );
}

function StepItem({ icon, label }: { icon: ReactNode; label: string }) {
  const interfaceLanguage = useInterfaceLanguage();
  void interfaceLanguage;
  return (
    <span className="tm-transition-step">
      {icon}
      {label}
    </span>
  );
}
