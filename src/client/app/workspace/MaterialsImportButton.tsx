import { useEffect, useRef, useState } from 'react';
import { Upload as UploadIcon } from 'lucide-react';
import { App, Button, Upload } from '@keeco/components/basic';
import { useAuth } from '@keeco/shared/auth';
import { authSubjectId } from '@keeco/shared/auth/subject';
import { interfaceCopy, useInterfaceLanguage } from '@keeco/shared/interfaceCopy';
import { uploadAgentAttachment } from '@keeco/shared/api/agentAttachments';
import { useFileReadOnlyPresentation } from '../../shared/hooks/useFileReadOnlyPresentation';
import { FILE_CATALOG_CHANGED } from './fileCatalogOperations';

export function MaterialsImportButton() {
  useInterfaceLanguage();
  const { user, status } = useAuth();
  const readOnly = useFileReadOnlyPresentation();
  if (readOnly || status !== 'authenticated') return null;
  return <ImportSelection key={`${authSubjectId(user)}:${user?.tenantId}`} />;
}

function ImportSelection() {
  const { message } = App.useApp();
  const active = useRef(true);
  const working = useRef(false);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    active.current = true;
    return () => {
      active.current = false;
    };
  }, []);
  async function importFiles(files: File[]) {
    if (working.current || files.length === 0) return;
    working.current = true;
    setBusy(true);
    let imported = 0;
    try {
      for (const file of files) {
        if (!active.current) return;
        await uploadAgentAttachment(file);
        imported++;
      }
      if (active.current)
        void message.success(
          interfaceCopy('已导入 {{count}} 个文件，可在“我的文件”查看。', { count: imported })
        );
    } catch (cause) {
      if (active.current)
        void message.error(
          [
            cause instanceof Error ? cause.message : interfaceCopy('文件导入失败。'),
            imported ? interfaceCopy('已导入 {{count}} 个文件。', { count: imported }) : '',
            interfaceCopy('请先在“我的文件”核对后再重新选择文件。')
          ]
            .filter(Boolean)
            .join(' ')
        );
    } finally {
      if (active.current) {
        window.dispatchEvent(new Event(FILE_CATALOG_CHANGED));
        setBusy(false);
      }
      working.current = false;
    }
  }
  return (
    <Upload
      className="materials-import-control"
      multiple
      showUploadList={false}
      disabled={busy}
      beforeUpload={(file, files) => {
        if (file === files[0]) void importFiles(files);
        return Upload.LIST_IGNORE;
      }}
    >
      <Button
        type="text"
        icon={<UploadIcon size={16} aria-hidden />}
        title={interfaceCopy('导入到我的文件')}
        loading={busy}
        disabled={busy}
      >
        {interfaceCopy('导入')}
      </Button>
    </Upload>
  );
}
