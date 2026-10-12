import { Alert } from '@keeco/components/basic';
import { useTranslation } from 'react-i18next';
import { useCan } from '@keeco/shared/auth';
import { ProPageContainer } from '@keeco/components/advanced';
import { useAdminRouteQuery } from '../../routing';
import { DefaultPasswordPanel } from '../settings/DefaultPasswordPanel';
import '../settings/SettingsPage.css';

/** 默认初始密码：新成员账号的初始口令策略，租户级配置。 */
export default function DefaultPasswordPage() {
  const { t } = useTranslation();
  const { tid: tenantId } = useAdminRouteQuery();
  const canManage = useCan('user.create');

  return (
    <ProPageContainer surface="admin" className="settings-page">
      {!tenantId && <Alert type="info" showIcon title={t('settings.tenantScopeRequired')} />}
      <DefaultPasswordPanel tenantEnabled={Boolean(tenantId)} canManage={canManage} />
    </ProPageContainer>
  );
}
