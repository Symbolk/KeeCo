import './ExternalAgentManager.css';
import { externalAgentIcons } from '../../shared/assets/logos/coding-agents';
import { Button } from '@keeco/components/basic';
import { useExternalAgents } from '../../shared/hooks/useExternalAgents';
import { useAuth } from '../../shared/auth';
import { useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import type { ExternalAgentProvider } from '@keeco/contracts';
import { loadNativeAgentCatalog } from './nativeAgentCatalog';

export function ExternalAgentManager({ keyword = '' }: { keyword?: string }) {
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
  const agents = catalog.data?.agents.filter((agent) =>
    `${agent.name} ${agent.aliases.join(' ')}`.toLowerCase().includes(keyword.toLowerCase())
  );
  return (
    <section aria-label="本地智能体">
      <div className="external-agent-toolbar">
        <Button type="text" loading={catalog.loading} onClick={() => void catalog.refresh()}>
          重新扫描
        </Button>
      </div>
      {catalog.error && <p role="alert">{catalog.error}</p>}
      {error && <p role="alert">{error}</p>}
      {busy && <p role="status">正在加载到项目和会话列表…</p>}
      {!catalog.data && !catalog.loading && !catalog.error && (
        <p>当前服务未提供桌面外部智能体运行能力。</p>
      )}
      {agents?.length === 0 && <p>没有找到匹配的本地智能体</p>}
      <div className="external-agent-list">
        {agents?.map((agent) => {
          const content = (
            <>
              <img src={externalAgentIcons[agent.provider]} alt="" width={32} height={32} />
              <span className="external-agent-name">{agent.name}</span>
              <span className="external-agent-installation">
                {agent.installed ? '已安装' : '未安装'}
              </span>
            </>
          );
          return (
            <button
              type="button"
              className="external-agent-row"
              key={agent.provider}
              disabled={!agent.installed || busy}
              onClick={() => void load(agent.provider)}
              title={agent.installed ? '加载到项目和会话列表' : '未安装'}
              aria-label={`${agent.name}，${agent.installed ? '已安装' : '未安装'}`}
            >
              {content}
            </button>
          );
        })}
      </div>
    </section>
  );
}
