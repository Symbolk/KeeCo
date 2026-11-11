import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { ArrowLeft } from 'lucide-react';
import { Button, Modal } from '@keeco/components/basic';
import { interfaceCopy } from '@keeco/shared/interfaceCopy';
import { AppStoreManagement } from './AppStoreManagement';
import { AppStoreNavigation } from './AppStoreNavigationView';
import { storeHref } from './appStoreNavigation';

const copy = (value: string) => interfaceCopy(value);

export function AppStoreManagementView({
  params,
  queryScope
}: {
  params: URLSearchParams;
  queryScope: string[];
}) {
  const navigate = useNavigate();
  const [dirty, setDirty] = useState(false);
  const [destination, setDestination] = useState<string>();
  const leave = (href: string) => (dirty ? setDestination(href) : navigate(href));
  return (
    <>
      <Button
        icon={<ArrowLeft size={16} />}
        onClick={() => leave(storeHref(params, { manage: null }))}
      >
        {copy('返回应用商店')}
      </Button>
      <header className="app-store-heading">
        <div>
          <h1>{copy('贡献中心')}</h1>
          <p className="app-store-page-description">
            {copy('上传应用来源，检查发布结果，管理条目与版本。')}
          </p>
        </div>
      </header>
      <AppStoreNavigation params={params} active="contribute" onNavigate={leave} />
      <AppStoreManagement queryScope={queryScope} onDirtyChange={setDirty} />
      <Modal
        open={destination !== undefined}
        overlaySize="compact"
        title={copy('放弃当前上传草稿？')}
        okText={copy('放弃并离开')}
        cancelText={copy('继续编辑')}
        onCancel={() => setDestination(undefined)}
        onOk={() => {
          if (destination !== undefined) navigate(destination);
        }}
      >
        <p>{copy('离开贡献中心会清除尚未提交的文件和填写内容。已经提交的发布记录会保留。')}</p>
      </Modal>
    </>
  );
}
