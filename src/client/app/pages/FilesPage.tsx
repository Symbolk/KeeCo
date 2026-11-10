import { interfaceCopy, useInterfaceLanguage } from '@keeco/shared/interfaceCopy';
import { Button as ControlButton } from '@keeco/components/basic/Controls';
import { useSearchParams } from 'react-router-dom';
import { Users, Home, ListTodo } from 'lucide-react';
import { GuestAccessEmpty, useSignedIn } from '../guestAccess';
import { FilesScopeResources, type FilesSection } from '../workspace/WorkspaceAppPanels';
import { PersonalFilesBrowser } from '../workspace/PersonalFilesBrowser';
import { PersonalFileTree } from '../workspace/PersonalFileTree';
import { FilesWorkbench } from '../workspace/FilesWorkbench';
import { useFileBrowserNavigation } from '../workspace/FileOpenContext';
import './FilesPage.css';

export default function FilesPage() {
  const interfaceLanguage = useInterfaceLanguage();
  void interfaceLanguage;
  const signedIn = useSignedIn();
  const [params] = useSearchParams();
  const section: FilesSection =
    params.get('section') === 'tenant'
      ? 'tenant'
      : params.get('section') === 'results'
        ? 'results'
        : 'self';
  return (
    <main className="files-page workspace-app-page" aria-label={interfaceCopy('文件与资料')}>
      {!signedIn ? (
        <GuestAccessEmpty description={interfaceCopy('登录后查看你的文件与资料')} />
      ) : (
        <FilesWorkbench navigation={<FileLocations section={section} />}>
          <section className="files-main files-directory-content">
            {section === 'self' ? (
              <PersonalFilesBrowser />
            ) : (
              <FilesScopeResources section={section} expanded />
            )}
          </section>
        </FilesWorkbench>
      )}
    </main>
  );
}
function FileLocations({ section }: { section: FilesSection }) {
  const interfaceLanguage = useInterfaceLanguage();
  void interfaceLanguage;
  const [params, setParams] = useSearchParams();
  const navigation = useFileBrowserNavigation();
  return (
    <>
      <nav className="files-location-links" aria-label={interfaceCopy('工作空间位置')}>
        {(
          [
            { value: 'self', label: interfaceCopy('我的文件'), Icon: Home },
            { value: 'tenant', label: interfaceCopy('共享资料'), Icon: Users },
            { value: 'results', label: interfaceCopy('工作成果'), Icon: ListTodo }
          ] as const
        ).map(({ value, label, Icon }) => (
          <ControlButton
            key={value}
            className={section === value ? 'is-current' : undefined}
            aria-current={section === value ? 'page' : undefined}
            onClick={() => {
              navigation?.showDirectory();
              setParams({
                ...(value === 'self' ? {} : { section: value }),
                ...(params.get('layout') === 'list' ? { layout: 'list' } : {})
              });
            }}
          >
            <Icon size={16} aria-hidden />
            {label}
          </ControlButton>
        ))}
      </nav>
      <div className="files-location-tree">
        <PersonalFileTree />
      </div>
    </>
  );
}
