import { ContentState } from '@keeco/components/basic/ContentState';
import { StatusNotice } from '@keeco/components/basic/StatusNotice';
import { useEffect, useRef, useState, type CSSProperties } from 'react';
import {
  ActionCard,
  Alert,
  Button,
  Input,
  Modal,
  PrimaryActionButton,
  theme
} from '@keeco/components/basic';
import { readConnectionCode, type ConnectionCode } from '@keeco/contracts';
import { ArrowLeft, ScanLine, Check, type LucideIcon } from 'lucide-react';
import { interfaceCopy, useInterfaceLanguage } from '@keeco/shared/interfaceCopy';
import { spectrumIcons } from '@keeco/shared/icons/SpectrumIcon';
import { SystemScanDialog } from '@keeco/plugins/connections/client/SystemScanDialog';
import { nativeCodeScanner } from '../../shared/scan/codeScanner';
import { ConnectionConfirmation } from '@keeco/plugins/connections/client/ConnectionConfirmation';
import { ModelSetupWizard } from './ModelConnectionForm';
import { DefaultModelSetup } from './DefaultModelSetup';
import { checkModelReadiness } from './modelReadiness';
import './personalWelcome.css';

export type WelcomeModelState = 'loading' | 'available' | 'empty' | 'error' | 'unavailable';
type Step = 'choice' | 'personal' | 'model' | 'enterprise' | 'device';
export interface PersonalWelcomeFlowProps {
  storageKey: string;
  signedIn: boolean;
  modelState: WelcomeModelState;
  checkingModels?: boolean;
  dialog?: boolean;
  initialStep?: 'choice' | 'model';
  onDismiss(): void;
  onStart(): void;
  onSignIn?: () => void;
  onRetryModels?: () => void | Promise<void>;
  onInteract?: () => void;
}

/** The choices select setup actions, never a personal/enterprise identity mode. */
export function PersonalWelcomeFlow({
  storageKey,
  signedIn,
  modelState,
  checkingModels = false,
  dialog = false,
  initialStep = 'choice',
  onDismiss,
  onStart,
  onSignIn,
  onRetryModels,
  onInteract
}: PersonalWelcomeFlowProps) {
  useInterfaceLanguage();
  const { token } = theme.useToken();
  const [step, setStep] = useState<Step>(initialStep);
  const [modelVisited, setModelVisited] = useState(initialStep === 'model');
  const [connected, setConnected] = useState(false);
  const [busy, setBusy] = useState(false);
  const [scanning, setScanning] = useState(false);
  const [selecting, setSelecting] = useState(false);
  const [checking, setChecking] = useState(false);
  const [connectionStatus, setConnectionStatus] = useState('');
  const [connectionValue, setConnectionValue] = useState('');
  const [showInvitationForm, setShowInvitationForm] = useState(false);
  const [connectionError, setConnectionError] = useState('');
  const [connection, setConnection] = useState<ConnectionCode | null>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const alive = useRef(true);
  const request = useRef(0);
  const ready = connected || modelState === 'available';
  const title = ready
    ? '准备好了，开始使用 KeeCo'
    : step === 'choice'
      ? '欢迎使用 KeeCo'
      : step === 'personal'
        ? '从哪里开始？'
        : step === 'model'
          ? '连接你的模型'
          : step === 'enterprise'
            ? '连接企业资源'
            : '连接已有设备';
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
      request.current++;
    };
  }, []);
  useEffect(() => {
    heading.current?.focus();
  }, [step, ready]);
  useEffect(() => {
    if (modelState === 'unavailable') {
      setStep('model');
      setModelVisited(true);
    }
  }, [modelState]);
  const go = (next: Step) => {
    onInteract?.();
    if (next === 'enterprise' || next === 'device') {
      setConnectionValue('');
      setShowInvitationForm(false);
      setConnectionError('');
      setConnectionStatus('');
    }
    setStep(next);
    if (next === 'model') setModelVisited(true);
  };
  const verifyConnection = async () => {
    if (checking) return;
    const current = ++request.current;
    setChecking(true);
    setConnectionStatus('');
    try {
      const result = await checkModelReadiness();
      if (!alive.current || request.current !== current) return;
      if (result.status === 'available') setConnected(true);
      else
        setConnectionStatus(
          result.status === 'empty'
            ? '尚未获得可用的默认模型，请选择已有模型或配置模型。'
            : '默认模型暂不可用，请检查连接与授权，或选择其他模型。'
        );
    } catch {
      if (alive.current && request.current === current)
        setConnectionStatus('暂时无法检查默认模型，请重试。');
    } finally {
      if (alive.current && request.current === current) setChecking(false);
    }
  };
  const style = {
    '--welcome-text': token.colorText,
    '--welcome-muted': token.colorTextSecondary,
    '--welcome-line': token.colorBorderSecondary,
    '--welcome-accent': token.colorPrimary,
    '--welcome-success': token.colorSuccess,
    '--welcome-error': token.colorError,
    '--welcome-surface': token.colorBgContainer,
    '--welcome-hover': token.colorFillTertiary
  } as CSSProperties;
  const choice = (
    label: string,
    next: Step,
    Icon: LucideIcon,
    description: string,
    action: string,
    detail?: string
  ) => (
    <ActionCard
      label={interfaceCopy(label)}
      description={
        <>
          {interfaceCopy(description)}
          {detail && (
            <>
              <br />
              {interfaceCopy(detail)}
            </>
          )}
        </>
      }
      icon={<Icon size={28} />}
      action={interfaceCopy(action)}
      emphasis={next === 'personal' || next === 'model'}
      onClick={() => go(next)}
    />
  );
  const content = (
    <div className="personal-welcome" data-step={ready ? 'ready' : step} style={style}>
      <header className="personal-welcome-heading">
        {step !== 'choice' && !ready && (
          <Button
            className="personal-welcome-back"
            type="text"
            icon={<ArrowLeft size={18} />}
            disabled={busy || checking}
            onClick={() => go(step === 'model' || step === 'device' ? 'personal' : 'choice')}
          >
            {interfaceCopy('上一步')}
          </Button>
        )}
        {ready && (
          <span className="personal-welcome-success">
            <Check size={34} strokeWidth={2.5} aria-hidden />
          </span>
        )}
        <h1 ref={heading} tabIndex={-1}>
          {interfaceCopy(title)}
        </h1>
        {step === 'choice' && !ready && <p>{interfaceCopy('选择你的开始方式')}</p>}
      </header>
      {ready ? (
        <div className="personal-welcome-ready">
          <dl className="personal-welcome-result" role="status">
            <div>
              <dt>{interfaceCopy('默认模型')}</dt>
              <dd className="personal-welcome-connected">
                <i />
                {interfaceCopy('已连接')}
              </dd>
            </div>
            <div>
              <dt>{interfaceCopy('使用范围')}</dt>
              <dd>{interfaceCopy('当前用户')}</dd>
            </div>
          </dl>
          <PrimaryActionButton size="large" block onClick={onStart}>
            {interfaceCopy('进入 KeeCo')}
          </PrimaryActionButton>
        </div>
      ) : !signedIn ? (
        <Button type="primary" onClick={onSignIn}>
          {interfaceCopy('登录并继续')}
        </Button>
      ) : modelState === 'loading' ? (
        <ContentState busy title={interfaceCopy('正在检查默认模型…')} />
      ) : (
        <>
          {modelState === 'error' && (
            <Alert
              type="warning"
              title={interfaceCopy('默认模型检查失败')}
              action={
                <Button type="text" loading={checkingModels} onClick={() => void onRetryModels?.()}>
                  {interfaceCopy('重试')}
                </Button>
              }
            />
          )}
          {step === 'choice' && (
            <div className="personal-welcome-choices">
              {choice(
                '个人使用',
                'personal',
                spectrumIcons.profile,
                '使用自己的模型，或连接已有设备',
                '开始设置'
              )}
              {choice(
                '连接企业资源',
                'enterprise',
                spectrumIcons.workspace,
                '使用组织提供的模型与设备',
                '连接企业'
              )}
            </div>
          )}
          {step === 'personal' && (
            <div className="personal-welcome-choices">
              {choice(
                '配置模型',
                'model',
                spectrumIcons.model,
                '选择供应商并填写 API Key',
                '配置模型',
                '使用自己的模型服务'
              )}
              {choice(
                '连接设备',
                'device',
                spectrumIcons.desktop,
                '连接已运行 KeeCo 的设备',
                '连接设备',
                '按授权使用设备上的资源'
              )}
            </div>
          )}
          {step === 'model' && modelState === 'unavailable' && (
            <Alert
              type="warning"
              title={interfaceCopy('默认模型暂不可用')}
              action={
                <Button type="text" onClick={() => setSelecting(true)}>
                  {interfaceCopy('选择已有模型')}
                </Button>
              }
            />
          )}
          {/* Keep draft and successful partial writes when navigating back. */}
          {modelVisited && (
            <div hidden={step !== 'model'}>
              <ModelSetupWizard
                embedded
                storageKey={storageKey}
                canConfigure={step === 'model'}
                onBusyChange={setBusy}
                onClose={onDismiss}
                onConnected={() => {
                  setBusy(false);
                  setConnected(true);
                }}
              />
            </div>
          )}
          {(step === 'enterprise' || step === 'device') && (
            <div className="personal-welcome-connect">
              {step === 'device' && (
                <ol className="personal-welcome-instructions">
                  <li>{interfaceCopy('在另一台设备打开「设备名片」')}</li>
                  <li>{interfaceCopy('扫描二维码，或粘贴设备名片内容')}</li>
                </ol>
              )}
              {step === 'enterprise' && (
                <p className="personal-welcome-connection-note">
                  {interfaceCopy('在 KeeCo 网页发起连接，或使用企业邀请。')}
                </p>
              )}
              {step === 'enterprise' && !showInvitationForm ? (
                <div className="personal-welcome-actions">
                  {nativeCodeScanner() && (
                    <Button type="primary" onClick={() => setScanning(true)}>
                      {interfaceCopy('扫一扫')}
                    </Button>
                  )}
                  <Button variant="outlined" onClick={() => setShowInvitationForm(true)}>
                    {interfaceCopy('使用已有邀请')}
                  </Button>
                </div>
              ) : (
                <form
                  className="personal-welcome-connect-form"
                  onSubmit={(event) => {
                    event.preventDefault();
                    setConnectionError('');
                    if (!connectionValue.trim() && nativeCodeScanner()) {
                      setScanning(true);
                      return;
                    }
                    try {
                      setConnection(readConnectionCode(connectionValue));
                    } catch {
                      setConnectionError('连接内容无效，请扫描或粘贴完整的连接码或邀请链接。');
                    }
                  }}
                >
                  <label htmlFor="welcome-connection">
                    {interfaceCopy(step === 'enterprise' ? '连接码或企业邀请' : '连接码')}
                  </label>
                  <Input
                    id="welcome-connection"
                    size="large"
                    autoComplete="off"
                    value={connectionValue}
                    onChange={(event) => setConnectionValue(event.target.value)}
                    placeholder={interfaceCopy(
                      step === 'enterprise' ? '粘贴连接码或企业邀请链接' : '粘贴设备名片内容'
                    )}
                    suffix={
                      nativeCodeScanner() ? (
                        <Button
                          type="text"
                          aria-label={interfaceCopy('扫一扫')}
                          icon={<ScanLine size={18} />}
                          onClick={() => setScanning(true)}
                        />
                      ) : undefined
                    }
                  />
                  {connectionError && (
                    <StatusNotice
                      as="p"
                      tone="error"
                      role="alert"
                      className="personal-welcome-connection-error"
                    >
                      {interfaceCopy(connectionError)}
                    </StatusNotice>
                  )}
                  <PrimaryActionButton
                    size="large"
                    block
                    htmlType="submit"
                    disabled={checking || (!connectionValue.trim() && !nativeCodeScanner())}
                  >
                    {interfaceCopy(
                      !connectionValue.trim() && nativeCodeScanner()
                        ? '扫一扫'
                        : step === 'enterprise'
                          ? '继续'
                          : '连接设备'
                    )}
                  </PrimaryActionButton>
                </form>
              )}
              {step === 'device' && (
                <p className="personal-welcome-connection-note">
                  {interfaceCopy('连接成功后，检查设备资源授权与默认模型')}
                </p>
              )}
              {connectionStatus && <Alert type="warning" title={interfaceCopy(connectionStatus)} />}
              {connectionStatus && (
                <div className="personal-welcome-actions">
                  <Button type="text" loading={checking} onClick={() => void verifyConnection()}>
                    {interfaceCopy('检查默认模型')}
                  </Button>
                  <Button type="text" disabled={checking} onClick={() => setSelecting(true)}>
                    {interfaceCopy('选择已有模型')}
                  </Button>
                </div>
              )}
              {step === 'enterprise' ? (
                <>
                  <p className="personal-welcome-connection-note">
                    {interfaceCopy('没有可用模型时，可联系管理员。')}
                  </p>
                </>
              ) : (
                <Button type="link" disabled={checking} onClick={() => go('model')}>
                  {interfaceCopy('改为配置本机模型')}
                </Button>
              )}
            </div>
          )}
        </>
      )}
    </div>
  );
  return (
    <>
      {dialog ? (
        <Modal
          open={!scanning && !selecting && !connection}
          headerHidden
          title={interfaceCopy(title)}
          footer={null}
          overlaySize="form"
          mobileFullscreen={false}
          afterOpenChange={(open) => {
            if (open) heading.current?.focus();
          }}
          closable={!busy}
          keyboard={!busy}
          onCancel={busy ? undefined : onDismiss}
          mask={{ closable: false }}
        >
          {content}
        </Modal>
      ) : (
        content
      )}
      {scanning && (
        <SystemScanDialog
          open
          title={interfaceCopy(step === 'enterprise' ? '连接企业资源' : '连接设备')}
          onClose={() => {
            setScanning(false);
            void verifyConnection();
          }}
        />
      )}
      {connection && (
        <ConnectionConfirmation
          open
          connection={connection}
          onClose={() => {
            setConnection(null);
            void verifyConnection();
          }}
          onRescan={() => {
            setConnection(null);
            setScanning(true);
          }}
        />
      )}
      {selecting && (
        <DefaultModelSetup
          onClose={() => setSelecting(false)}
          onReady={() => {
            setSelecting(false);
            setConnected(true);
          }}
        />
      )}
    </>
  );
}
