import { useEffect, useState } from 'react';
import { Button } from '@keeco/components/basic/Controls';
import { Alert } from '@keeco/components/basic';
import { invokeOffice } from '../../shared/api/office';
import { GuestAccessEmpty, useSignedIn } from '../guestAccess';
import { FilesWorkbench } from '../workspace/FilesWorkbench';
import { OfficeStartTab } from '../workspace/OfficeStartTab';
import './FilesPage.css';

export default function OfficePage() {
  const signedIn = useSignedIn();
  const [error, setError] = useState('');
  const [ready, setReady] = useState(false);
  const [revision, setRevision] = useState(0);
  useEffect(() => {
    if (!signedIn) return;
    let active = true;
    setReady(false);
    setError('');
    void invokeOffice('capabilities', {})
      .then(() => {
        if (active) setReady(true);
      })
      .catch((reason) => {
        if (active) setError(reason instanceof Error ? reason.message : 'Office 插件暂不可用');
      });
    return () => {
      active = false;
    };
  }, [signedIn, revision]);
  return (
    <main className="files-page workspace-app-page" aria-label="Office 工作台">
      {!signedIn ? (
        <GuestAccessEmpty description="打开你的 Office 文档与资料" />
      ) : error ? (
        <div>
          <Alert showIcon type="error" title="Office 工作台暂不可用" description={error} />
          <Button htmlType="button" onClick={() => setRevision((value) => value + 1)}>
            重新连接
          </Button>
        </div>
      ) : !ready ? (
        <p role="status">正在打开 Office 工作台…</p>
      ) : (
        <FilesWorkbench initialStart layoutScope="office">
          <OfficeStartTab />
        </FilesWorkbench>
      )}
    </main>
  );
}
