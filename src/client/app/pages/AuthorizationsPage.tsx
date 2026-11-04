import { authSubjectId } from '@keeco/shared/auth/subject';
import { interfaceCopy, useInterfaceLanguage } from '@keeco/shared/interfaceCopy';
import CapabilityAuthorizationPage from '../permissions/CapabilityAuthorizationPage';
import { PendingAuthorizations } from '../permissions/PendingAuthorizations';
import { Tabs } from '@keeco/components/basic';
import { useSearchParams } from 'react-router-dom';
import { useAuth } from '@keeco/shared/auth';
import '../shells/UserTaskDefaultsSettings.css';
import './AuthorizationsPage.css';

export default function AuthorizationsPage() {
  const interfaceLanguage = useInterfaceLanguage();
  void interfaceLanguage;
  const [params, setParams] = useSearchParams();
  const { user } = useAuth();
  const identity = `${authSubjectId(user)}:${user?.tenantId}:${user?.id}`;
  const view = params.get('view') === 'waiting' ? 'waiting' : 'permissions';
  return (
    <main className="app-settings-page app-authorizations-page" aria-label={interfaceCopy('授权')}>
      <div className="app-settings-page-body">
        <header className="authorization-page-header">
          <h1>{interfaceCopy('授权')}</h1>
        </header>
        <Tabs
          aria-label={interfaceCopy('授权视图')}
          activeKey={view}
          items={[
            { key: 'permissions', label: interfaceCopy('谁可以做什么') },
            { key: 'waiting', label: interfaceCopy('等待我决定') }
          ]}
          onChange={(key) => {
            const next = new URLSearchParams(params);
            if (key === 'waiting') next.set('view', key);
            else next.delete('view');
            setParams(next);
          }}
        />
        <div className="authorization-view" hidden={view !== 'permissions'}>
          <CapabilityAuthorizationPage key={identity} embedded active={view === 'permissions'} />
        </div>
        <div className="authorization-view" hidden={view !== 'waiting'}>
          <PendingAuthorizations active={view === 'waiting'} />
        </div>
      </div>
    </main>
  );
}
