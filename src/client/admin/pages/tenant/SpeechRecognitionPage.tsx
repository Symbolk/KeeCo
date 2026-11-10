import { Alert } from '@keeco/components/basic';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router-dom';
import { useCan } from '@keeco/shared/auth';
import { ManagementToolbarContext } from '@keeco/shared/auth/ManagementScopeContext';
import { ProPageContainer } from '@keeco/components/advanced';
import { useContext } from 'react';
import { useActiveTenantScope } from '@keeco/shared/api/tenantScope';
import { useCompactViewport } from '@keeco/shared/hooks/useCompactViewport';
import { EnterpriseSpeechModel } from '../settings/EnterpriseSpeechModel';
import { AsrPanel } from '../settings/AsrPanel';
import '../settings/SettingsPage.css';

/** 语音识别：租户级 ASR 供应商与密钥配置。 */
export default function SpeechRecognitionPage() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const compact = useCompactViewport();
  const tenantId = useActiveTenantScope();
  const canManage = useCan('model.manage');
  const toolbar = useContext(ManagementToolbarContext);
  const tenantName = toolbar?.name || '';

  return (
    <ProPageContainer surface="admin" className="settings-page speech-recognition-page">
      {!tenantId && <Alert type="info" showIcon title={t('settings.tenantScopeRequired')} />}
      {tenantId && (
        <div className="settings-stack" key={tenantId}>
          <AsrPanel
            key={tenantId}
            tenantId={tenantId}
            canManage={canManage}
            tenantName={tenantName}
            onBack={compact ? () => navigate(-1) : undefined}
          />
          <EnterpriseSpeechModel tenantId={tenantId} canManage={canManage} />
        </div>
      )}
    </ProPageContainer>
  );
}
