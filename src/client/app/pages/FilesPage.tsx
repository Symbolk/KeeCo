import { ContentState } from '@keeco/components/basic';
import { interfaceCopy, useInterfaceLanguage } from '@keeco/shared/interfaceCopy';
import { PluginSurface } from '@keeco/components/advanced/PluginSurface';
import { useSearchParams } from 'react-router-dom';
import { GuestAccessEmpty } from '@keeco/components/advanced/auth/GuestAccess';
import { useSignedIn } from '@keeco/shared/auth/useSignedIn';
import { FilesScopeResources, type FilesSection } from '../workspace/WorkspaceAppPanels';
import { PersonalFilesBrowser } from '../workspace/PersonalFilesBrowser';
import { FilesWorkbench } from '../workspace/FilesWorkbench';
import { MaterialsLibrary } from '../workspace/MaterialsLibrary';
import { materialSection } from '../workspace/MaterialsNavigation';
import { useLocalFolders } from '../workspace/LocalFolders';
import { LocalFilesBrowser } from '../workspace/LocalFilesBrowser';
import './FilesPage.css';

export default function FilesPage() {
  const interfaceLanguage = useInterfaceLanguage();
  void interfaceLanguage;
  const signedIn = useSignedIn();
  const folders = useLocalFolders();
  const [params] = useSearchParams();
  const section: FilesSection =
    params.get('section') === 'tenant'
      ? 'tenant'
      : params.get('section') === 'results'
        ? 'results'
        : 'self';
  const all = materialSection('/files', params.toString()) === 'all';
  return (
    <main className="files-page workspace-app-page" aria-label={interfaceCopy('资料')}>
      {!signedIn ? (
        <GuestAccessEmpty description={interfaceCopy('登录后查看你的文件与资料')} />
      ) : params.get('section') === 'local' ? (
        <section className="files-main files-directory-content">
          {folders?.host ? (
            <LocalFilesBrowser />
          ) : (
            <ContentState
              layout="fill"
              title={interfaceCopy('本机文件')}
              description={interfaceCopy('请在 Mac 或 Windows 桌面版中打开本机文件。')}
            />
          )}
        </section>
      ) : params.get('section') === 'templates' ? (
        <section className="files-main files-directory-content files-templates">
          <PluginSurface slot="market.section" id="templates" />
        </section>
      ) : section !== 'self' ? (
        <section className="files-main files-directory-content">
          <FilesScopeResources key={section} section={section} expanded />
        </section>
      ) : (
        <FilesWorkbench>
          <section className="files-main files-directory-content">
            {all ? <MaterialsLibrary /> : <PersonalFilesBrowser />}
          </section>
        </FilesWorkbench>
      )}
    </main>
  );
}
