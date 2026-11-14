import { useRef, useState } from 'react';
import { Link, useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import { externalAgentProviderSchema, type ExternalAgentAvailability } from '@keeco/contracts';
import { useExternalAgents } from '@keeco/plugins/builtin/external-agents/client/hooks/useExternalAgents';
import { Button, ContentState, Dropdown, IconButton } from '@keeco/components/basic';
import { BookOpen, ExternalLink, MessageCircle, MoreHorizontal, Settings } from 'lucide-react';
import { interfaceCopy as copy } from '@keeco/shared/interfaceCopy';
import { externalAgentIcons } from '@keeco/shared/assets/logos/coding-agents';
import { ExternalAgentDetail } from './ExternalAgentDetail';
import { capabilityDetailHref, capabilitySettingsHref } from './capabilityNavigation';
import { agentDescriptions, agentStateLabels } from '../../permissions/externalAgentPresentation';
import { loadNativeAgentCatalog } from '../../permissions/nativeAgentCatalog';
import { agentMentionNavigationState } from '../../agentLaunchNavigation';
import './ExternalAgentsCatalog.css';

export function ExternalAgentsCatalog({
  search,
  installedOnly,
  management = false
}: {
  search: string;
  installedOnly: boolean;
  management?: boolean;
}) {
  const navigate = useNavigate();
  const location = useLocation();
  const [params, setParams] = useSearchParams();
  const parsed = externalAgentProviderSchema.safeParse(params.get('external'));
  const selected = parsed.success ? parsed.data : undefined;
  // Inventory browsing never launches authentication probes. The user starts live checks.
  const inventory = useExternalAgents(true, 'installation');
  const [checkingEnabled, setCheckingEnabled] = useState(false);
  const live = checkingEnabled || Boolean(selected);
  const execution = useExternalAgents(live);
  const catalog = live ? execution : inventory;
  const records = execution.data?.agents ?? inventory.data?.agents;
  const checked = Boolean(execution.data);
  function checkConnections() {
    if (live) void execution.refresh();
    else setCheckingEnabled(true);
  }
  const [failure, setFailure] = useState('');
  const [loadingHistory, setLoadingHistory] = useState(false);
  const working = useRef(false);
  const selectedAgent = records?.find((agent) => agent.provider === selected);
  const query = search.trim().toLocaleLowerCase();
  const agents = records?.filter(
    (agent) =>
      (!installedOnly || agent.installed) &&
      [
        agent.name,
        ...agent.aliases,
        agent.connectionProtocol ?? '',
        agentDescriptions[agent.provider]
      ]
        .join(' ')
        .toLocaleLowerCase()
        .includes(query)
  );
  function manageHref(agent: ExternalAgentAvailability) {
    const next = new URLSearchParams(params);
    next.set('external', agent.provider);
    return `${location.pathname}?${next}`;
  }
  function start(agent: ExternalAgentAvailability) {
    if (!checked || !agent.available || catalog.loading || !catalog.settled) return;
    navigate('/session', {
      state: agentMentionNavigationState({
        id: `external:${agent.provider}`,
        name: agent.name,
        avatarUrl: externalAgentIcons[agent.provider]
      })
    });
  }
  async function history(agent: ExternalAgentAvailability) {
    if (working.current || !agent.installed) return;
    working.current = true;
    setLoadingHistory(true);
    setFailure('');
    try {
      const result = await loadNativeAgentCatalog(agent.provider);
      navigate(
        result.projectIds[0]
          ? `/session?project=${encodeURIComponent(result.projectIds[0])}`
          : '/session',
        {
          state: { nativeCatalogTruncated: result.truncated }
        }
      );
    } catch {
      setFailure('项目和会话加载未完成，请重试。');
    } finally {
      working.current = false;
      setLoadingHistory(false);
    }
  }
  if (selected)
    return (
      <>
        <div className="capability-breadcrumb">
          <Button
            onClick={() => {
              const next = new URLSearchParams(params);
              next.delete('external');
              next.delete('tab');
              setParams(next);
            }}
          >
            {copy('返回列表')}
          </Button>
          <span aria-hidden> / </span>
          <span>{selectedAgent?.name ?? copy('智能体')}</span>
        </div>
        {selectedAgent ? (
          <ExternalAgentDetail
            agent={selectedAgent}
            management={management}
            checking={catalog.loading || !catalog.settled}
            error={catalog.error}
            onManage={() =>
              navigate(
                capabilitySettingsHref(
                  'agents',
                  { external: selected },
                  location.pathname + location.search
                )
              )
            }
            onDetails={() =>
              navigate(
                capabilityDetailHref('agents', { external: selected }, params.get('returnTo'))
              )
            }
            onStart={() => start(selectedAgent)}
            onHistory={() => void history(selectedAgent)}
            onRefresh={checkConnections}
          />
        ) : (
          <ContentState
            busy={catalog.loading || !catalog.settled}
            title={copy(
              catalog.error ??
                (catalog.loading || !catalog.settled
                  ? '正在检查本机智能体…'
                  : '当前服务未提供桌面外部智能体运行能力。')
            )}
            actions={<Button onClick={checkConnections}>{copy('重新扫描')}</Button>}
          />
        )}
        {failure && <p role="alert">{copy(failure)}</p>}
        {loadingHistory && <p role="status">{copy('正在加载到项目和会话列表…')}</p>}
      </>
    );
  return (
    <section
      className="external-agents-catalog application-catalog-group"
      aria-label={copy('本机外部智能体')}
    >
      <div className="external-agent-catalog-heading">
        <h2>{copy('本机外部智能体')}</h2>
        {management && (
          <Button loading={catalog.loading} onClick={checkConnections}>
            {copy('检查连接')}
          </Button>
        )}
      </div>
      {catalog.loading && !records && <ContentState title={copy('正在检查本机智能体…')} busy />}
      {catalog.error && (
        <ContentState
          tone="error"
          title={copy(catalog.error)}
          actions={<Button onClick={() => void catalog.refresh()}>{copy('重新扫描')}</Button>}
        />
      )}
      {catalog.settled && !records && !catalog.error && (
        <ContentState title={copy('当前服务未提供桌面外部智能体运行能力。')} />
      )}
      {agents?.length === 0 && (
        <ContentState
          title={copy(
            installedOnly && !query ? '未发现已安装的外部智能体' : '没有找到匹配的本地智能体'
          )}
        />
      )}
      {failure && <p role="alert">{copy(failure)}</p>}
      {loadingHistory && <p role="status">{copy('正在加载到项目和会话列表…')}</p>}
      <ul className="application-list">
        {agents?.map((agent) => {
          const ready = checked && agent.available && catalog.settled && !catalog.loading;
          const guide = /^https:\/\//i.test(agent.installationUrl)
            ? agent.installationUrl
            : undefined;
          return (
            <li className="application-row" key={agent.provider}>
              <Link
                className="application-row-main"
                to={manageHref(agent)}
                title={agent.message}
                onClick={checkConnections}
              >
                <img
                  className="external-agent-catalog-icon"
                  src={externalAgentIcons[agent.provider]}
                  alt=""
                />
                <span className="application-row-copy">
                  <span className="application-row-title">
                    <strong>{agent.name}</strong>
                    <span className="application-row-state">
                      {copy(
                        checked ||
                          !agent.installed ||
                          ['unsupported', 'disabled'].includes(agent.state)
                          ? agentStateLabels[agent.state]
                          : '已安装 · 未检查连接'
                      )}
                    </span>
                  </span>
                  <span>{copy(agentDescriptions[agent.provider])}</span>
                  <span className="external-agent-catalog-protocol">
                    {copy('本机')}
                    {agent.connectionProtocol ? ` · ${agent.connectionProtocol}` : ''}
                  </span>
                </span>
              </Link>
              <Dropdown
                trigger={['click']}
                placement="bottomRight"
                menu={{
                  items: [
                    {
                      key: 'start',
                      label: copy('开始会话'),
                      icon: <MessageCircle size={16} />,
                      disabled: !ready
                    },
                    { key: 'manage', label: copy('管理'), icon: <Settings size={16} /> },
                    {
                      key: 'history',
                      label: copy('查看项目与会话'),
                      icon: <BookOpen size={16} />,
                      disabled: !agent.installed || loadingHistory || catalog.loading
                    },
                    ...(!agent.installed && guide
                      ? [
                          {
                            key: 'guide',
                            label: (
                              <a href={guide} target="_blank" rel="noopener noreferrer">
                                {copy('安装指南')}
                              </a>
                            ),
                            icon: <ExternalLink size={16} />
                          }
                        ]
                      : [])
                  ],
                  onClick: ({ key }) => {
                    if (key === 'start') start(agent);
                    if (key === 'manage') {
                      checkConnections();
                      navigate(
                        capabilitySettingsHref(
                          'agents',
                          { external: agent.provider },
                          management ? (params.get('returnTo') ?? undefined) : manageHref(agent)
                        )
                      );
                    }
                    if (key === 'history') void history(agent);
                  }
                }}
              >
                <IconButton
                  label={copy('{{v0}}的更多操作', { v0: agent.name })}
                  icon={<MoreHorizontal size={16} />}
                  size="small"
                  aria-haspopup="menu"
                />
              </Dropdown>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
