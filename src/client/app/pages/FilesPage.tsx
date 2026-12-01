import { interfaceCopy, useInterfaceLanguage } from '@keeco/shared/interfaceCopy';
import { ContentState } from '@keeco/components/basic';
import { PluginSurface } from '@keeco/components/advanced/PluginSurface';
import { useState, useEffect } from 'react';
import { FILE_CATALOG_CHANGED } from '../workspace/fileCatalogOperations';
import { useLocation, useSearchParams } from 'react-router-dom';
import { GuestAccessEmpty } from '@keeco/components/advanced/auth/GuestAccess';
import { FilesScopeResources } from '../workspace/WorkspaceAppPanels';
import type { FileEntry } from '../workspace/FileEntries';
import { PersonalFilesBrowser } from '../workspace/PersonalFilesBrowser';
import { PersonalFileTree } from '../workspace/PersonalFileTree';
import { FilesWorkbench } from '../workspace/FilesWorkbench';
import { MaterialsLibrary } from '../workspace/MaterialsLibrary';
import { materialSection } from '../workspace/MaterialsNavigation';
import { useLocalFolders } from '../workspace/LocalFolders';
import { useAuth } from '@keeco/shared/auth';
import { LocalFilesBrowser } from '../workspace/LocalFilesBrowser';
import './FilesPage.css';

export default function FilesPage() {
  const interfaceLanguage = useInterfaceLanguage();
  void interfaceLanguage;
  const { status, user } = useAuth();
  const location = useLocation();
  const [preview, setPreview] = useState<{ entry: FileEntry; path: string; visit: string }>();
  useEffect(() => {
    const dismiss = () => setPreview(undefined);
    window.addEventListener(FILE_CATALOG_CHANGED, dismiss);
    return () => window.removeEventListener(FILE_CATALOG_CHANGED, dismiss);
  }, []);
  const visit = JSON.stringify([user?.tenantId, user?.id, location.key]);
  const signedIn = status === 'authenticated';
  const folders = useLocalFolders();
  const [params] = useSearchParams();
  const section = materialSection('/files', params.toString());
  return (
    <main className="files-page workspace-app-page" aria-label={interfaceCopy('资料')}>
      {!signedIn ? (
        <GuestAccessEmpty description={interfaceCopy('登录后查看你的文件与资料')} />
      ) : section === 'local' ? (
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
      ) : section === 'templates' ? (
        <section className="files-main files-directory-content files-templates">
          <PluginSurface
            slot="market.section"
            id="templates"
            unavailableTitle={interfaceCopy('模板')}
            loadingScope="module"
          />
        </section>
      ) : section === 'tenant' ? (
        <section className="files-main files-directory-content">
          <FilesScopeResources key={section} section={section} expanded />
        </section>
      ) : (
        <FilesWorkbench
          navigation={
            section === 'self' ? (
              <PersonalFileTree
                previewEntry={preview?.visit === visit ? preview.entry : undefined}
                onPreview={(entry, path) => setPreview({ entry, path, visit })}
                onDismissPreview={() => setPreview(undefined)}
              />
            ) : undefined
          }
        >
          <section className="files-main files-directory-content">
            {section === 'all' ? (
              <MaterialsLibrary />
            ) : (
              <PersonalFilesBrowser
                treePreview={preview?.visit === visit ? preview : undefined}
                onDismissTreePreview={() => setPreview(undefined)}
              />
            )}
          </section>
        </FilesWorkbench>
      )}
    </main>
  );
}
