import { StatusNotice } from '@keeco/components/basic/StatusNotice';
import { useSearchParams, Link } from 'react-router-dom';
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
        <p>{interfaceCopy('请返回发起授权的插件重试。')}</p>
      ) : state === 'connected' ? (
        <p>{interfaceCopy('请返回插件查看已授权的账号。')}</p>
      ) : (
        <StatusNotice as="p" tone="info" role="status">
          {interfaceCopy('请返回发起授权的插件查看进度。')}
        </StatusNotice>
      )}
      <Link to="/settings/capabilities/plugins">{interfaceCopy('打开插件管理')}</Link>
    </main>
  );
}
