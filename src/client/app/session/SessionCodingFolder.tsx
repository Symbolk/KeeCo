import { useEffect, useRef, useState } from 'react';
import { FolderOpen } from 'lucide-react';
import { Button } from '@keeco/components/basic/Controls';
import { apiCommand, apiGet } from '../../shared/api/client';
import { interfaceCopy, useInterfaceLanguage } from '@keeco/shared/interfaceCopy';

type Folder = { id: string; path: string };
export function SessionCodingFolder({
  sessionId,
  disabled,
  onPick,
  onError,
  onBusy
}: {
  sessionId?: string | undefined;
  disabled: boolean;
  onPick: (selection: { name: string; token: string }) => Promise<Folder>;
  onError: (message: string) => void;
  onBusy: (busy: boolean) => void;
}) {
  useInterfaceLanguage();
  const [available, setAvailable] = useState(false);
  const [folder, setFolder] = useState<Folder | null>(null);
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(Boolean(sessionId));
  const active = useRef(false);
  useEffect(() => {
    active.current = true;
    void apiGet<{ available: boolean }>('/api/v1/session-folders')
      .then((value) => {
        if (active.current) setAvailable(value.available);
      })
      .catch((error) => {
        if (active.current) onError(error.message);
      });
    return () => {
      active.current = false;
    };
  }, [onError]);
  useEffect(() => {
    if (!sessionId || !available) return;
    let current = true;
    setLoading(true);
    void apiGet<{ folder: Folder | null }>(`/api/v1/sessions/${sessionId}/coding-folder`)
      .then(({ folder }) => {
        if (current) setFolder(folder);
      })
      .catch((error) => {
        if (current) onError(error.message);
      })
      .finally(() => {
        if (current) setLoading(false);
      });
    return () => {
      current = false;
    };
  }, [sessionId, available, onError]);
  if (!available) return null;
  if (folder)
    return (
      <span className="sess-project-local-context" title={folder.path}>
        <FolderOpen size={15} />
        {folder.path.split('/').pop()}
      </span>
    );
  async function choose() {
    if (busy || disabled) return;
    setBusy(true);
    onBusy(true);
    try {
      const { selection } = await apiCommand<{ selection: { name: string; token: string } | null }>(
        '/api/v1/session-folders/choose',
        {}
      );
      if (selection && active.current) {
        const bound = await onPick(selection);
        if (active.current) setFolder(bound);
      }
    } catch (error) {
      if (active.current)
        onError(error instanceof Error ? error.message : interfaceCopy('操作失败，请重试。'));
    } finally {
      if (active.current) {
        setBusy(false);
        onBusy(false);
      }
    }
  }
  return (
    <Button
      htmlType="button"
      className="sess-text-button"
      disabled={disabled || busy || loading}
      onClick={() => void choose()}
    >
      <FolderOpen size={15} />
      {interfaceCopy('选择工作文件夹')}
    </Button>
  );
}
