import { ModelUsageHistory } from './ModelUsageHistory';
import { Button, ContentState, Modal, UnifiedSearchInput } from '@keeco/components/basic';
import { useEffect, useRef, useState } from 'react';
import { SlidersHorizontal } from 'lucide-react';
import {
  ProviderDirectory,
  ProviderMark
} from '@keeco/components/advanced/ProviderConnectionFields';
import { DefaultModelSetup } from '../onboarding/DefaultModelSetup';
import { ModelSetupWizard } from '../onboarding/ModelConnectionForm';
import { setupProviders } from '@keeco/contracts/omniroute/setup-providers';
import { useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import { startupModelKey } from '../onboarding/modelReadiness';
import { SettingsTabs } from '@keeco/components/advanced/SettingsTabs';
import { useDesktopWindow } from '@keeco/components/advanced/DesktopWindowContext';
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
      : ['services', 'history', 'voice', 'routing'].includes(requested ?? '')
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
            children: (
              <DefaultModelSetup
                inline
                onConfigure={() => {
                  const next = new URLSearchParams({ tab: 'services', connect: 'directory' });
                  setParams(next, { state: { fromModelSetup: true } });
                }}
              />
            )
          },
          {
            key: 'services',
            label: interfaceCopy('模型服务'),
            children: (
              <ProviderSettingsConnection
                choice={connect ?? 'directory'}
                active={active === 'services'}
                fromSetup={fromSetup}
                openConnection={openConnection}
                onSaved={(defaultSaved) => {
                  if (defaultSaved && subjectId) {
                    void queryClient.invalidateQueries({
                      queryKey: [
                        user?.kind === 'local-owner' ? 'local-owner' : 'account',
                        subjectId,
                        'default-model'
                      ]
                    });
                    void queryClient.invalidateQueries({ queryKey: startupModelKey(subjectId) });
                  }
                  if (fromSetup && defaultSaved) navigate(-1);
                  else openConnection();
                }}
              />
            )
          },
          {
            key: 'history',
            label: interfaceCopy('使用记录'),
            children: <ModelUsageHistory active={active === 'history'} />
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
  active,
  fromSetup,
  openConnection,
  onSaved
}: {
  choice: string;
  active: boolean;
  fromSetup: boolean;
  openConnection(choice?: string): void;
  onSaved(defaultSaved: boolean): void;
}) {
  const preset = setupProviders.find((entry) => entry.id === choice);
  const custom = choice === 'custom';
  const title = interfaceCopy(preset?.label ?? '自定义供应商');
  const [busy, setBusy] = useState(false);
  const foreground = useDesktopWindow()?.foreground !== false;
  const [visibleChoice, setVisibleChoice] = useState<string>();
  useEffect(() => {
    if (!active || !foreground || (!custom && !preset)) return;
    // A restored workspace surface must be visible before its dialog claims focus.
    const frame = requestAnimationFrame(() => setVisibleChoice(choice));
    return () => {
      cancelAnimationFrame(frame);
      setVisibleChoice(undefined);
    };
  }, [active, foreground, choice, custom, preset]);
  const [search, setSearch] = useState('');
  const services = useRef<HTMLDivElement>(null);
  return (
    <div className="model-settings-services" ref={services}>
      <div className="provider-directory-tools">
        <UnifiedSearchInput
          type="search"
          aria-label={interfaceCopy('搜索模型或供应商')}
          placeholder={interfaceCopy('搜索模型或供应商')}
          value={search}
          onChange={setSearch}
          allowClear
        />
        <Button
          variant="outlined"
          data-choice="custom"
          icon={<SlidersHorizontal size={15} />}
          onClick={() => openConnection('custom')}
        >
          {interfaceCopy('自定义供应商')}
        </Button>
      </div>
      <PersonalModelSettings view="services" sharedSearch={search} />
      <section className="model-settings-directory" aria-label={interfaceCopy('供应商目录')}>
        <h2>{interfaceCopy('供应商目录')}</h2>
        <ProviderDirectory sharedSearch={search} onChange={openConnection} />
      </section>
      {active && foreground && visibleChoice === choice && (custom || preset) && (
        <Modal
          open
          className="model-settings-dialog"
          overlaySize="form"
          footer={null}
          keyboard={!busy}
          closable={!busy}
          mask={{ closable: false }}
          onCancel={() => {
            if (busy) return;
            openConnection('directory');
            requestAnimationFrame(() => {
              const section = services.current;
              const button =
                section?.querySelector<HTMLElement>(`[data-choice="${choice}"]`) ??
                section?.querySelector<HTMLElement>('input');
              button?.focus();
            });
          }}
          title={
            <span className="model-settings-dialog-title">
              {preset ? (
                <ProviderMark name={preset.label} address={preset.baseUrl} />
              ) : (
                <SlidersHorizontal size={21} aria-hidden />
              )}
              <span>
                {title}
                {preset && <small>{new URL(preset.baseUrl).host}</small>}
              </span>
            </span>
          }
        >
          <ModelSetupWizard
            key={choice}
            embedded
            manage
            fixedChoice={choice}
            chatSetup={fromSetup}
            storageKey="model-service-settings"
            onClose={() => openConnection('directory')}
            onBusyChange={setBusy}
            onConnected={onSaved}
          />
        </Modal>
      )}
    </div>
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
