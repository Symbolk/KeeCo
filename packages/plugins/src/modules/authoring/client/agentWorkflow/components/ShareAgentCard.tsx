import { ContentState } from '@keeco/components/basic/ContentState';
import { StatusNotice } from '@keeco/components/basic/StatusNotice';
import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Alert, Button, Modal, QRCode, copyTextToClipboard } from '@keeco/components/basic';
import { interfaceCopy } from '@keeco/shared/interfaceCopy';
import { loadAgentCard } from '@keeco/shared/scan/agentCard';

export function ShareAgentCard({ agentId }: { agentId: string }) {
  const [open, setOpen] = useState(false);
  const [notice, setNotice] = useState('');
  const card = useQuery({
    queryKey: ['shared-agent-card', agentId],
    enabled: open,
    retry: false,
    queryFn: ({ signal }) => loadAgentCard(agentId, signal)
  });
  return (
    <>
      <Button
        onClick={() => {
          setNotice('');
          setOpen(true);
        }}
      >
        {interfaceCopy('分享 KeeCo 名片')}
      </Button>
      <Modal
        open={open}
        title={interfaceCopy('分享 KeeCo 名片')}
        onCancel={() => setOpen(false)}
        footer={null}
        overlaySize="compact"
      >
        {card.isPending ? (
          <ContentState busy title={interfaceCopy('正在读取名片…')} />
        ) : card.isError || !card.data ? (
          <>
            <Alert
              type="warning"
              title={interfaceCopy(
                '名片不可用：请确认部署已配置 HTTPS 名片地址，公开名片的版本已发布并安装。'
              )}
            />
            <Button onClick={() => void card.refetch()}>{interfaceCopy('重试')}</Button>
          </>
        ) : (
          <>
            <h3>{card.data.name}</h3>
            <QRCode value={card.data.link} size={224} />
            <p>{card.data.link}</p>
            <p>{interfaceCopy('分享链接仅供发现，调用者需要自己的授权。')}</p>
            <Button
              onClick={async () =>
                setNotice(
                  (await copyTextToClipboard(card.data.link))
                    ? '链接已复制'
                    : '复制失败，请手动复制链接。'
                )
              }
            >
              {interfaceCopy('复制链接')}
            </Button>
            {notice && (
              <StatusNotice as="p" tone="info" role="status">
                {interfaceCopy(notice)}
              </StatusNotice>
            )}
          </>
        )}
      </Modal>
    </>
  );
}
