import { interfaceCopy, useInterfaceLanguage } from '@keeco/shared/interfaceCopy';
import { PluginSurface } from '@keeco/components/advanced/PluginSurface';
import { Link, useLocation, useSearchParams } from 'react-router-dom';
import { GuestAccessEmpty } from '@keeco/components/advanced/auth/GuestAccess';
import { useSignedIn } from '@keeco/shared/auth/useSignedIn';
import { FilesScopeResources, type FilesSection } from '../workspace/WorkspaceAppPanels';
import { PersonalFilesBrowser } from '../workspace/PersonalFilesBrowser';
import { FilesWorkbench } from '../workspace/FilesWorkbench';
import { MaterialsLibrary } from '../workspace/MaterialsLibrary';
import { materialSection } from '../workspace/MaterialsNavigation';
import './FilesPage.css';

export default function FilesPage() {
  const interfaceLanguage = useInterfaceLanguage();
  void interfaceLanguage;
  const signedIn = useSignedIn();
  const [params] = useSearchParams();
  const location = useLocation();
  const back = location.state?.materialsReturn;
  const returnTo =
    typeof back === 'string' &&
    /^\/(?:files|knowledge|memory|highlights)(?:[/?#]|$)/.test(back) &&
    !back.startsWith('/files?section=templates')
      ? back
      : '/files';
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
      ) : params.get('section') === 'templates' ? (
        <section className="files-main files-directory-content files-templates">
          {!params.has('id') && (
            <>
              <Link to={returnTo}>{interfaceCopy('返回资料空间')}</Link>
              <h1>{interfaceCopy('从模板新建')}</h1>
            </>
          )}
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
