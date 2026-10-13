import { Button as ControlButton } from '@keeco/components/basic/Controls';
import { useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Users, Home, ListTodo } from 'lucide-react';
import { GuestAccessEmpty, useSignedIn } from '../guestAccess';
import { FilesScopeResources, type FilesSection } from '../workspace/WorkspaceAppPanels';
import { PersonalFilesBrowser } from '../workspace/PersonalFilesBrowser';
import { FilesWorkbench } from '../workspace/FilesWorkbench';
import './FilesPage.css';

export default function FilesPage() {
  const signedIn = useSignedIn();
  const [params, setParams] = useSearchParams();
  const section: FilesSection =
    params.get('section') === 'tenant'
      ? 'tenant'
      : params.get('section') === 'results'
        ? 'results'
        : 'self';
  const [rootRevision, setRootRevision] = useState(0);
  function switchSection(next: FilesSection) {
    setParams({
      ...(next === 'self' ? {} : { section: next }),
      ...(params.get('layout') === 'list' ? { layout: 'list' } : {})
    });
    if (next === 'self') setRootRevision((value) => value + 1);
  }
  return (
    <main className="files-page workspace-app-page" aria-label="文件与资料">
      {!signedIn ? (
        <GuestAccessEmpty description="登录后查看你的文件与资料" />
      ) : (
        <FilesWorkbench>
          <div className="files-explorer">
            <aside className="files-navigation" aria-label="工作空间位置">
              <div className="files-navigation-title">工作空间</div>
              <nav aria-label="工作空间导航">
                {(
                  [
                    { value: 'self', label: '我的文件', Icon: Home },
                    { value: 'tenant', label: '共享资料', Icon: Users },
                    { value: 'results', label: '工作成果', Icon: ListTodo }
                  ] as const
                ).map(({ value, label, Icon }) => (
                  <ControlButton
                    key={value}
                    htmlType="button"
                    className={section === value ? 'is-current' : undefined}
                    aria-current={section === value ? 'page' : undefined}
                    onClick={() => switchSection(value)}
                  >
                    <Icon size={17} aria-hidden />
                    {label}
                  </ControlButton>
                ))}
              </nav>
            </aside>
            {section === 'self' ? (
              <section className="files-main">
                <PersonalFilesBrowser key={rootRevision} />
              </section>
            ) : (
              <section className="files-main">
                <FilesScopeResources section={section} expanded />
              </section>
            )}
          </div>
        </FilesWorkbench>
      )}
    </main>
  );
}
