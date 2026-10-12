import { Alert } from '@keeco/components/basic';
import { useTranslation } from 'react-i18next';
import { useCan } from '@keeco/shared/auth';
import { ProPageContainer } from '@keeco/components/advanced';
import { useAdminRouteQuery } from '../../routing';
import { AsrPanel } from '../settings/AsrPanel';
import '../settings/SettingsPage.css';

/** 语音识别：租户级 ASR 供应商与密钥配置。 */
export default function SpeechRecognitionPage() {
  const { t } = useTranslation();
  const { tid: tenantId } = useAdminRouteQuery();
  const canManage = useCan('user.create');

  return (
    <ProPageContainer surface="admin" className="settings-page">
      {!tenantId && <Alert type="info" showIcon title={t('settings.tenantScopeRequired')} />}
      <AsrPanel tenantEnabled={Boolean(tenantId)} canManage={canManage} />
    </ProPageContainer>
  );
}
