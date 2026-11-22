import { StatusNotice } from '@keeco/components/basic/StatusNotice';
import { AssetIdentifier } from '@keeco/components/basic/AssetIdentifier';
import { interfaceCopy, useInterfaceLanguage } from '@keeco/shared/interfaceCopy';
import './ExternalAgentManager.css';
import { externalAgentIcons } from '../../shared/assets/logos/coding-agents';
import { Button } from '@keeco/components/basic';
import { useExternalAgents } from '@keeco/plugins/external-agents/client/hooks/useExternalAgents';
import { useAuth } from '../../shared/auth';
import { useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import type { ExternalAgentProvider } from '@keeco/contracts';
import { loadNativeAgentCatalog } from './nativeAgentCatalog';

export function ExternalAgentManager({
  keyword = '',
  installedOnly = false,
  grouped = false
}: {
  keyword?: string;
  installedOnly?: boolean;
  grouped?: boolean;
}) {
  const interfaceLanguage = useInterfaceLanguage();
  void interfaceLanguage;
  const { status } = useAuth();
  const navigate = useNavigate();
  const [busy, setBusy] = useState(false);
  const working = useRef(false);
  const [error, setError] = useState('');
  async function load(provider: ExternalAgentProvider) {
    if (working.current) return;
    working.current = true;
    setBusy(true);
    setError('');
    try {
      const result = await loadNativeAgentCatalog(provider);
      navigate(
        result.projectIds[0]
          ? `/session?project=${encodeURIComponent(result.projectIds[0])}`
          : '/session',
        { state: { nativeCatalogTruncated: result.truncated } }
      );
    } catch {
      setError('项目和会话加载未完成，请重试。');
    } finally {
      working.current = false;
      setBusy(false);
    }
  }
  const catalog = useExternalAgents(status === 'authenticated', 'installation');
  const agents = catalog.data?.agents.filter(
    (agent) =>
      (!installedOnly || agent.installed) &&
      `${agent.name} ${agent.aliases.join(' ')}`.toLowerCase().includes(keyword.toLowerCase())
  );
  return (
    <section aria-label={interfaceCopy('本地智能体')}>
      {grouped && <h2>{interfaceCopy('本机外部智能体')}</h2>}
      <div className="external-agent-toolbar">
        <Button type="text" loading={catalog.loading} onClick={() => void catalog.refresh()}>
          {interfaceCopy('重新扫描')}
        </Button>
      </div>
      {catalog.error && (
        <StatusNotice as="p" tone="error" role="alert">
          {catalog.error}
        </StatusNotice>
      )}
      {error && (
        <StatusNotice as="p" tone="error" role="alert">
          {error}
        </StatusNotice>
      )}
      {busy && (
        <StatusNotice as="p" tone="loading" role="status">
          {interfaceCopy('正在加载到项目和会话列表…')}
        </StatusNotice>
      )}
      {!catalog.data && !catalog.loading && !catalog.error && (
        <p>{interfaceCopy('当前服务未提供桌面外部智能体运行能力。')}</p>
      )}
      {agents?.length === 0 && (
        <p>
          {interfaceCopy(
            installedOnly && !keyword ? '未发现已安装的外部智能体' : '没有找到匹配的本地智能体'
          )}
        </p>
      )}
      <div className="external-agent-list">
        {agents?.map((agent) => {
          const content = (
            <>
              <img src={externalAgentIcons[agent.provider]} alt="" width={32} height={32} />
              <span className="external-agent-identity">
                <span className="external-agent-name">{agent.name}</span>
                <AssetIdentifier value={agent.provider} />
                {grouped && agent.installed && (
                  <small>
                    {interfaceCopy(
                      agent.state === 'unsupported' ? '当前连接方式不受支持' : '调用状态未检查'
                    )}
                  </small>
                )}
              </span>
              <span className="external-agent-installation">
                {agent.installed ? interfaceCopy('已安装') : interfaceCopy('未安装')}
              </span>
            </>
          );
          return (
            <Button
              htmlType="button"
              className="external-agent-row"
              key={agent.provider}
              disabled={!agent.installed || busy}
              onClick={() => void load(agent.provider)}
              title={
                agent.installed ? interfaceCopy('加载到项目和会话列表') : interfaceCopy('未安装')
              }
              aria-label={`${agent.name}，${agent.installed ? '已安装' : '未安装'}`}
            >
              {content}
            </Button>
          );
        })}
      </div>
    </section>
  );
}
