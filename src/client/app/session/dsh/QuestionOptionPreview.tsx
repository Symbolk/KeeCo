import { StatusNotice } from '@keeco/components/basic/StatusNotice';
import { useEffect, useState, type JSX } from 'react';
import { readAgentAttachmentBlob } from '../../../shared/api/agentAttachments';
import { interfaceCopy } from '@keeco/shared/interfaceCopy';
export function QuestionOptionPreview({ attachmentId }: { attachmentId: string }): JSX.Element {
  const [url, setUrl] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    const controller = new AbortController();
    let objectUrl: string | undefined;
    readAgentAttachmentBlob(attachmentId, controller.signal, 2_000_000)
      .then((blob) => {
        if (!blob.type.startsWith('image/')) {
          setFailed(true);
          return;
        }
        objectUrl = URL.createObjectURL(blob);
        setUrl(objectUrl);
      })
      .catch(() => {
        if (!controller.signal.aborted) setFailed(true);
      });
    return () => {
      controller.abort();
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [attachmentId]);
  if (failed)
    return (
      <StatusNotice as="span" tone="warning" className="sess-dock-option-missing">
        {interfaceCopy('预览不可用')}
      </StatusNotice>
    );
  if (!url)
    return <span className="sess-dock-option-missing">{interfaceCopy('正在加载预览')}</span>;
  return <img className="sess-dock-option-preview" src={url} alt="" />;
}
