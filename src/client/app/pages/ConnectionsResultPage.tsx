import { useNavigate, useSearchParams } from 'react-router-dom';
import { PrimaryActionButton } from '@keeco/components/basic';
import { interfaceCopy, useInterfaceLanguage } from '@keeco/shared/interfaceCopy';
import './ConnectionsResultPage.css';

/**
 * 授权回跳结果页（2026-10-30 身份、设备与连接器的插件设计 §6 统一
 * OAuth 回调）：云端 `/api/v1/connections/oauth/callback` 完成处理后跳到
 * 这里。只呈现结果与去向，不承载流程。
 */
export default function ConnectionsResultPage() {
  useInterfaceLanguage();
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const state = params.get('state') ?? params.get('error') ?? '';
  const failed = params.has('error') || state === 'failed' || state === 'expired';
  const title = failed
    ? interfaceCopy('连接未完成')
    : state === 'connected'
      ? interfaceCopy('已连接')
      : interfaceCopy('授权结果尚未确认');

  return (
    <main className="connections-result">
      <h1>{title}</h1>
      {failed ? (
        <p>{interfaceCopy('授权失败或已过期，可以在连接设置中重试。')}</p>
      ) : state === 'connected' ? (
        <p>{interfaceCopy('服务已连接，可以在服务连接中管理。')}</p>
      ) : (
        <p role="status">{interfaceCopy('请返回服务连接查看状态，未完成时可重新授权。')}</p>
      )}
      <PrimaryActionButton onClick={() => navigate('/profile/connections')}>
        {interfaceCopy('打开连接设置')}
      </PrimaryActionButton>
    </main>
  );
}
