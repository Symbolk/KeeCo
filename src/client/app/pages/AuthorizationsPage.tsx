import { interfaceCopy, useInterfaceLanguage } from '@keeco/shared/interfaceCopy';
import CapabilityAuthorizationPage from '../permissions/CapabilityAuthorizationPage';
import '../shells/UserTaskDefaultsSettings.css';
import './AuthorizationsPage.css';

export default function AuthorizationsPage() {
  const interfaceLanguage = useInterfaceLanguage();
  void interfaceLanguage;
  return (
    <main
      className="app-settings-page app-authorizations-page"
      aria-label={interfaceCopy('能力与授权')}
    >
      <div className="app-settings-page-body">
        <CapabilityAuthorizationPage />
      </div>
    </main>
  );
}
