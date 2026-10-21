import { useState } from 'react';
import { Button } from '@keeco/components/basic';
import { apiCommand } from '../../shared/api/client';

export type ExternalProjectGrant = {
  id: string;
  path: string;
  state: 'pending' | 'active' | 'revoked';
};

/** Only the native host supplies the path; the browser submits an opaque grant. */
export function ExternalProjectAccess({
  provider,
  sessionId,
  grant,
  onChange
}: {
  provider: 'codex' | 'zcode' | 'workbuddy' | 'deepseek-harness' | 'hermes-agent' | 'openclaw';
  sessionId?: string;
  grant: ExternalProjectGrant | undefined;
  onChange: (grant: ExternalProjectGrant | undefined) => void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function act(action: 'choose' | 'approve' | 'revoke') {
    setBusy(true);
    setError('');
    try {
      const result = await apiCommand<{ grant: ExternalProjectGrant | null }>(
        `/api/v1/external-agents/${provider}/projects/${action === 'choose' ? 'choose' : `${grant!.id}/${action}`}`,
        action === 'choose' && sessionId ? { sessionId } : {}
      );
      if (result.grant) onChange(result.grant);
    } catch {
      setError('目录操作未完成。请确认桌面宿主已更新，并选择普通项目目录。');
    } finally {
      setBusy(false);
    }
  }
  return (
    <section aria-label="智能体项目目录">
      <Button
        type="text"
        disabled={busy || grant?.state === 'active'}
        onClick={() => void act('choose')}
      >
        {sessionId ? '授权原项目目录' : '选择本地项目'}
      </Button>
      {grant && grant.state !== 'revoked' && (
        <>
          <p>{grant.path}</p>
          <p>
            {grant.state === 'active'
              ? '已授权此智能体在当前会话访问该目录；每次写入和修改仍需单独审批。'
              : '允许此智能体在当前会话读取此目录，并提出文件修改请求？'}
          </p>
          {grant.state === 'pending' && (
            <Button type="text" disabled={busy} onClick={() => void act('approve')}>
              允许访问目录
            </Button>
          )}
          <Button type="text" disabled={busy} onClick={() => void act('revoke')}>
            {grant.state === 'pending' ? '取消' : '撤销目录授权'}
          </Button>
        </>
      )}
      {grant?.state === 'revoked' && <p>目录授权已撤销。</p>}
      {error && <p role="alert">{error}</p>}
    </section>
  );
}
