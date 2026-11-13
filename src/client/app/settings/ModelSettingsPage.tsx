import { Button, ContentState } from '@keeco/components/basic';
import { useSearchParams } from 'react-router-dom';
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
  const [params, setParams] = useSearchParams();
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
            children: <PersonalModelSettings view="services" />
          },
          {
            key: 'voice',
            label: interfaceCopy('语音输入'),
            children: (
              <div className="keeco-appearance">
                <VoiceInputSettings showIntro={false} />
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
