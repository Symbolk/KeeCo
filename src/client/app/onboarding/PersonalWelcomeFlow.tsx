import { interfaceCopy, useInterfaceLanguage } from '@keeco/shared/interfaceCopy';
import { PrimaryActionButton } from '@keeco/components/basic';
import { Disclosure } from '@keeco/components/basic/Disclosure';
import { Button as ControlButton } from '@keeco/components/basic/Controls';
import { useState, type CSSProperties } from 'react';
import { Alert, Button, Modal, theme } from '@keeco/components/basic';
import { ArrowRight, CheckCircle2, LockKeyhole } from 'lucide-react';
import logo from '../../shared/assets/logo-mark.png';
import { ModelSetupWizard } from './ModelConnectionForm';
import './personalWelcome.css';

export type WelcomeModelState = 'loading' | 'available' | 'empty' | 'error';
export interface PersonalWelcomeFlowProps {
  storageKey: string;
  signedIn: boolean;
  modelState: WelcomeModelState;
  dialog?: boolean;
  onDismiss: () => void;
  onStart: () => void;
  onSignIn?: () => void;
  onRetryModels?: () => void;
}

/** Direct provider setup using the account and storage owned by KeeCo. */
export function PersonalWelcomeFlow({
  storageKey,
  signedIn,
  modelState,
  dialog = false,
  onDismiss,
  onStart,
  onSignIn,
  onRetryModels
}: PersonalWelcomeFlowProps) {
  const interfaceLanguage = useInterfaceLanguage();
  void interfaceLanguage;
  const { token } = theme.useToken();
  const [connected, setConnected] = useState(false);
  const [busy, setBusy] = useState(false);
  const ready = connected || modelState === 'available';
  const style = {
    '--welcome-background': token.colorBgLayout,
    '--welcome-surface': token.colorBgContainer,
    '--welcome-text': token.colorText,
    '--welcome-muted': token.colorTextSecondary,
    '--welcome-line': token.colorBorderSecondary,
    '--welcome-accent': token.colorPrimary,
    '--welcome-accent-soft': token.colorPrimaryBg
  } as CSSProperties;
  const content = (
    <div className="personal-welcome" style={style}>
      <div className="personal-welcome-shell">
        <header className="personal-welcome-brand">
          <img src={logo} alt="" />
          <span>KeeCo</span>
        </header>
        <main className="personal-welcome-card">
          {!ready && (
            <header className="personal-welcome-intro">
              <h1>{interfaceCopy('欢迎使用 KeeCo')}</h1>
              <p>{interfaceCopy('连接一个模型即可开始。以后可以随时更换或添加。')}</p>
            </header>
          )}
          {ready ? (
            <section className="personal-welcome-ready" aria-label={interfaceCopy('配置完成')}>
              <CheckCircle2 size={32} aria-hidden />
              <h1>{connected ? interfaceCopy('模型连接成功') : interfaceCopy('已有可用模型')}</h1>
              <p>
                {connected
                  ? interfaceCopy('连接已保存，并设为你的默认模型。')
                  : interfaceCopy('无需重复填写密钥，直接开始使用。')}
              </p>
              <PrimaryActionButton size="large" block onClick={onStart}>
                {interfaceCopy('开始使用 KeeCo')}
              </PrimaryActionButton>
            </section>
          ) : (
            <>
              {!signedIn && (
                <div className="personal-welcome-login">
                  <LockKeyhole size={17} aria-hidden />
                  <span>{interfaceCopy('登录后，配置会保存到你的账号。')}</span>
                  <PrimaryActionButton onClick={onSignIn}>
                    {interfaceCopy('登录并继续')}
                  </PrimaryActionButton>
                </div>
              )}
              {signedIn && modelState === 'loading' ? (
                <p role="status" className="personal-welcome-status">
                  {interfaceCopy('正在检查可用模型…')}
                </p>
              ) : null}
              {signedIn && modelState === 'error' ? (
                <Alert
                  type="warning"
                  showIcon
                  title={interfaceCopy('暂时无法读取已有模型')}
                  description={interfaceCopy('可以重试检查，或继续添加连接。')}
                  action={<Button onClick={onRetryModels}>{interfaceCopy('重试')}</Button>}
                />
              ) : null}
              {signedIn && (
                <ModelSetupWizard
                  embedded
                  canConfigure={modelState !== 'loading'}
                  storageKey={storageKey}
                  onBusyChange={setBusy}
                  onClose={onDismiss}
                  onConnected={() => setConnected(true)}
                />
              )}
              <Disclosure className="personal-welcome-help">
                <Disclosure.Summary>{interfaceCopy('还没有 API Key？')}</Disclosure.Summary>
                <p>
                  {interfaceCopy(
                    'API Key 是模型服务商提供的访问密钥，可以在所选服务商的控制台创建。暂时没有也可以先看看工作台，以后从「个人中心 → 模型接入」继续配置。'
                  )}
                </p>
              </Disclosure>
            </>
          )}
        </main>
        {!ready && (
          <footer className="personal-welcome-footer">
            <span>{interfaceCopy('设置可以稍后完成。')}</span>
            <ControlButton htmlType="button" disabled={busy} onClick={onDismiss}>
              {interfaceCopy('先看看工作台 ')}
              <ArrowRight size={14} aria-hidden />
            </ControlButton>
          </footer>
        )}
      </div>
    </div>
  );
  return dialog ? (
    <Modal
      open
      footer={null}
      title={
        <span className="model-setup-accessible-title">{interfaceCopy('开始使用 KeeCo')}</span>
      }
      closable={!busy}
      keyboard={!busy}
      onCancel={busy ? undefined : onDismiss}
      mask={{ closable: false }}
      overlaySize="standard"
      className="personal-welcome-dialog"
    >
      {content}
    </Modal>
  ) : (
    content
  );
}
