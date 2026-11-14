import { Button, ContentState } from '@keeco/components/basic';
import { useEffect, useRef, useState } from 'react';
import { ArrowLeft, LayoutGrid, SlidersHorizontal } from 'lucide-react';
import {
  ProviderDirectory,
  ProviderMark
} from '@keeco/components/advanced/ProviderConnectionFields';
import { ModelSetupWizard } from '../onboarding/ModelConnectionForm';
import { setupProviders } from '@keeco/contracts/omniroute/setup-providers';
import { useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import { startupModelKey } from '../onboarding/modelReadiness';
import { SettingsTabs } from '@keeco/components/advanced/SettingsTabs';
import { useSettingsLayout } from '@keeco/components/advanced/SettingsLayout';
import { useAuth } from '@keeco/shared/auth';
import { authSubjectId } from '@keeco/shared/auth/subject';
import { useSelfExecutionModels } from '@keeco/shared/hooks';
import { interfaceCopy, useInterfaceLanguage } from '@keeco/shared/interfaceCopy';
import { PersonalModelSettings } from '../pages/PersonalModelSettings';
import { ModelRoutingSettings } from '../shells/ModelRoutingSettings';
import { VoiceInputSettings } from '@keeco/plugins/builtin/speech/client/VoiceInputSettings';
import './ModelSettingsPage.css';

export default function ModelSettingsPage() {
  useInterfaceLanguage();
  const layout = useSettingsLayout();
  const { user } = useAuth();
  const subjectId = authSubjectId(user);
  const queryClient = useQueryClient();
  const [params, setParams] = useSearchParams();
  const location = useLocation();
  const navigate = useNavigate();
  const connect = params.get('connect');
  const fromSetup = location.state?.fromModelSetup === true;
  const openConnection = (choice?: string) => {
    const next = new URLSearchParams(params);
    next.set('tab', 'services');
    if (choice) next.set('connect', choice);
    else next.delete('connect');
    setParams(next, { replace: Boolean(connect), state: choice ? location.state : null });
  };
  const requested = params.get('tab');
  const active =
    requested === 'connected'
      ? 'services'
      : ['services', 'voice', 'routing'].includes(requested ?? '')
        ? requested!
        : 'defaults';
  return (
    <main className="model-settings-page" aria-label={interfaceCopy('模型')}>
      {!layout && <h1>{interfaceCopy('模型')}</h1>}
      <SettingsTabs
        key={subjectId}
        activeKey={active}
        onChange={(tab) =>
          setParams((current) => {
            const next = new URLSearchParams(current);
            next.delete('connect');
            if (tab === 'defaults') next.delete('tab');
            else next.set('tab', tab);
            return next;
          })
        }
        items={[
          {
            key: 'defaults',
            label: interfaceCopy('默认模型'),
            children: <PersonalModelSettings view="default" />
          },
          {
            key: 'services',
            label: interfaceCopy('模型服务'),
            children:
              active === 'services' && connect ? (
                <ProviderSettingsConnection
                  choice={connect}
                  fromSetup={fromSetup}
                  openConnection={openConnection}
                  onDefaultSaved={() => {
                    if (!subjectId) return;
                    void queryClient.invalidateQueries({
                      queryKey: [
                        user?.kind === 'local-owner' ? 'local-owner' : 'account',
                        subjectId,
                        'default-model'
                      ]
                    });
                    void queryClient.invalidateQueries({ queryKey: startupModelKey(subjectId) });
                  }}
                  exit={() => {
                    if (fromSetup) navigate(-1);
                    else openConnection();
                  }}
                />
              ) : (
                <PersonalModelSettings
                  view="services"
                  onConnect={() => openConnection('directory')}
                />
              )
          },
          {
            key: 'voice',
            label: interfaceCopy('语音输入'),
            children: (
              <div className="keeco-appearance">
                <VoiceInputSettings showIntro={false} />
                <Button
                  type="link"
                  onClick={() =>
                    setParams((current) => {
                      const next = new URLSearchParams(current);
                      next.set('tab', 'services');
                      return next;
                    })
                  }
                >
                  {interfaceCopy('管理转写模型与供应商')}
                </Button>
              </div>
            )
          },
          {
            key: 'routing',
            label: interfaceCopy('自动路由'),
            children: <RoutingPanel />
          }
        ]}
      />
    </main>
  );
}

function ProviderSettingsConnection({
  choice,
  fromSetup,
  openConnection,
  onDefaultSaved,
  exit
}: {
  choice: string;
  fromSetup: boolean;
  openConnection(choice?: string): void;
  onDefaultSaved(): void;
  exit(): void;
}) {
  const preset = setupProviders.find((service) => service.id === choice);
  const custom = choice === 'custom';
  const inDirectory = !preset && !custom;
  const title = interfaceCopy(preset?.label ?? (custom ? '自定义供应商' : '供应商目录'));
  const backLabel = inDirectory ? (fromSetup ? '返回' : '返回模型服务') : '返回供应商目录';
  const heading = useRef<HTMLHeadingElement>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    heading.current?.focus();
  }, [choice]);
  return (
    <section className="model-settings-connection" aria-label={title}>
      <Button
        type="text"
        className="model-settings-back"
        disabled={busy}
        icon={<ArrowLeft size={16} aria-hidden />}
        onClick={() => (inDirectory ? exit() : openConnection('directory'))}
      >
        {interfaceCopy(backLabel)}
      </Button>
      <div className={`model-settings-connection-header${inDirectory ? ' is-directory' : ''}`}>
        {preset ? (
          <ProviderMark name={preset.label} address={preset.baseUrl} />
        ) : (
          <span className="model-settings-provider-icon">
            {custom ? (
              <SlidersHorizontal size={22} aria-hidden />
            ) : (
              <LayoutGrid size={22} aria-hidden />
            )}
          </span>
        )}
        <div>
          <h2 tabIndex={-1} ref={heading}>
            {title}
          </h2>
          {preset && <small>{new URL(preset.baseUrl).host}</small>}
        </div>
      </div>
      <div hidden={!inDirectory}>
        <ProviderDirectory onChange={(id) => openConnection(id)} />
      </div>
      {!inDirectory && (
        <ModelSetupWizard
          key={choice}
          embedded
          manage
          fixedChoice={choice}
          chatSetup={fromSetup}
          storageKey="model-service-settings"
          onClose={exit}
          onBusyChange={setBusy}
          onConnected={(defaultSaved) => {
            if (defaultSaved) onDefaultSaved();
            if (defaultSaved && fromSetup) exit();
            else openConnection();
          }}
        />
      )}
    </section>
  );
}

function RoutingPanel() {
  const { user, status } = useAuth();
  const subjectId = authSubjectId(user);
  const models = useSelfExecutionModels({
    enabled: status === 'authenticated',
    includePersonalProviders: true,
    scopeKey: subjectId
  });
  if (models.isLoading) return <ContentState busy title={interfaceCopy('正在加载模型')} />;
  if (models.isError)
    return (
      <ContentState
        tone="error"
        title={interfaceCopy('模型加载失败')}
        actions={<Button onClick={() => void models.refetch()}>{interfaceCopy('重试')}</Button>}
      />
    );
  return (
    <div className="keeco-appearance">
      <ModelRoutingSettings
        subjectId={subjectId}
        models={(models.data ?? []).map((model) => ({
          value: model.modelCatalogId || model.modelId,
          label: model.displayName || model.modelId,
          disabled: Boolean(model.unavailableReason),
          modelOrigin: model.modelOrigin,
          enterpriseProvided: model.enterpriseProvided
        }))}
      />
    </div>
  );
}
