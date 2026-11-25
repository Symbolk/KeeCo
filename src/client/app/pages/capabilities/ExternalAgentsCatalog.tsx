import { LoadFailure } from '@keeco/components/basic/LoadFailure';
import { StatusNotice } from '@keeco/components/basic/StatusNotice';
import {
  CapabilityList,
  CapabilityListItem
} from '@keeco/components/advanced/market/CapabilityList';
import { useRef, useState, type ReactNode } from 'react';
import { useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import { externalAgentProviderSchema, type ExternalAgentAvailability } from '@keeco/contracts';
import { useExternalAgents } from '@keeco/plugins/external-agents/client/hooks/useExternalAgents';
import { Button, ContentState, Dropdown, IconButton } from '@keeco/components/basic';
import { BookOpen, ExternalLink, MessageCircle, MoreHorizontal, Settings } from 'lucide-react';
import { interfaceCopy as copy } from '@keeco/shared/interfaceCopy';
import { externalAgentIcons } from '@keeco/shared/assets/logos/coding-agents';
import { PluginCatalogStatus } from '../PluginCatalogStatus';
import { ExternalAgentDetail, ExternalAgentListSwitch } from './ExternalAgentDetail';
import { capabilityDetailHref, capabilitySettingsHref } from './capabilityNavigation';
import {
  externalAgentDisplay,
  agentStateLabels
} from '../../permissions/externalAgentPresentation';
import { loadNativeAgentCatalog } from '../../permissions/nativeAgentCatalog';
import { agentMentionNavigationState } from '../../agentLaunchNavigation';

export function useExternalAgentDirectory(enabled: boolean, selected: boolean) {
  const inventory = useExternalAgents(enabled, 'installation');
  const [checkingEnabled, setCheckingEnabled] = useState(false);
  const live = enabled && (checkingEnabled || selected);
  const execution = useExternalAgents(live);
  const catalog = live ? execution : inventory;
  const records = execution.data?.agents ?? inventory.data?.agents;
  function checkConnections() {
    if (live) void execution.refresh();
    else setCheckingEnabled(true);
  }
  function statusOf(agent: ExternalAgentAvailability) {
    if (!execution.data && agent.installed && !['unsupported', 'disabled'].includes(agent.state))
      return 'local:unchecked';
    if (agent.state === 'disabled' || agent.state === 'not-installed') return agent.state;
    return 'local:' + agent.state;
  }
  return { catalog, records, checked: !!execution.data, checkConnections, statusOf };
}

export function localAgentStatusLabel(status: string) {
  const state = status.slice('local:'.length);
  return copy(
    state === 'unchecked'
      ? '已安装 · 未检查连接'
      : (agentStateLabels[state as ExternalAgentAvailability['state']] ?? '待确认')
  );
}

export function matchesExternalAgent(agent: ExternalAgentAvailability, search: string) {
  return [
    agent.name,
    externalAgentDisplay(agent).name,
    ...agent.aliases,
    agent.connectionProtocol ?? '',
    externalAgentDisplay(agent).description
  ]
    .join(' ')
    .toLocaleLowerCase()
    .includes(search.trim().toLocaleLowerCase());
}

export function ExternalAgentsCatalog({
  directory,
  agents,
  context,
  hostControl,
  management = false
}: {
  directory: ReturnType<typeof useExternalAgentDirectory>;
  agents: ExternalAgentAvailability[] | undefined;
  context: (key: string) => { pluginFocus: string; pluginScroll: number };
  hostControl?: ReactNode;
  management?: boolean;
}) {
  const navigate = useNavigate();
  const location = useLocation();
  const [params, setParams] = useSearchParams();
  const parsed = externalAgentProviderSchema.safeParse(params.get('external'));
  const selected = parsed.success ? parsed.data : undefined;
  const { catalog, records, checked, checkConnections, statusOf } = directory;
  const [failure, setFailure] = useState('');
  const [loadingHistory, setLoadingHistory] = useState(false);
  const working = useRef(false);
  const selectedAgent = records?.find((agent) => agent.provider === selected);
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
        avatarUrl: agent.icon ?? externalAgentIcons[agent.provider]
      })
    });
  }
  async function history(agent: ExternalAgentAvailability) {
    if (working.current || !agent.installed || agent.state === 'disabled') return;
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
  function back() {
    const next = new URLSearchParams(params);
    next.delete('external');
    next.delete('tab');
    setParams(next, { state: location.state });
  }
  if (selected)
    return (
      <>
        {selectedAgent ? (
          <ExternalAgentDetail
            agent={selectedAgent}
            onBack={back}
            management={management}
            hostControl={hostControl}
            checking={catalog.loading || !catalog.settled}
            error={catalog.error}
            onManage={() =>
              navigate(
                capabilitySettingsHref(
                  'agents',
                  { external: selected },
                  location.pathname + location.search
                ),
                { state: location.state }
              )
            }
            onDetails={() =>
              navigate(
                capabilityDetailHref('agents', { external: selected }, params.get('returnTo')),
                { state: location.state }
              )
            }
            onStart={() => start(selectedAgent)}
            onHistory={() => void history(selectedAgent)}
            onRefresh={checkConnections}
          />
        ) : (
          <>
            <Button onClick={back}>{copy('返回列表')}</Button>
            <ContentState
              busy={catalog.loading || !catalog.settled}
              title={copy(
                catalog.error ??
                  (catalog.loading || !catalog.settled
                    ? '正在检查本机智能体…'
                    : '当前服务未提供桌面外部智能体运行能力。')
              )}
              actions={
                <Button variant="outlined" onClick={checkConnections}>
                  {copy('重新扫描')}
                </Button>
              }
            />
          </>
        )}
        {failure && (
          <StatusNotice as="p" tone="error" role="alert">
            {copy(failure)}
          </StatusNotice>
        )}
        {loadingHistory && (
          <StatusNotice as="p" tone="loading" role="status">
            {copy('正在加载到项目和会话列表…')}
          </StatusNotice>
        )}
      </>
    );
  if (agents?.length === 0 && !management && !catalog.loading && !catalog.error) return null;
  return (
    <CapabilityList
      title={copy('本机外部智能体')}
      controls={
        management && (
          <Button variant="outlined" loading={catalog.loading} onClick={checkConnections}>
            {copy('检查连接')}
          </Button>
        )
      }
      notice={
        <>
          {catalog.loading && !records && <ContentState title={copy('正在检查本机智能体…')} busy />}
          {catalog.error && <LoadFailure title={copy(catalog.error)} onRetry={catalog.refresh} />}
          {catalog.settled && !records && !catalog.error && (
            <ContentState title={copy('当前服务未提供桌面外部智能体运行能力。')} />
          )}
          {failure && (
            <StatusNotice as="p" tone="error" role="alert">
              {copy(failure)}
            </StatusNotice>
          )}
          {loadingHistory && (
            <StatusNotice as="p" tone="loading" role="status">
              {copy('正在加载到项目和会话列表…')}
            </StatusNotice>
          )}
        </>
      }
    >
      {agents?.map((agent) => {
        const ready = checked && agent.available && catalog.settled && !catalog.loading;
        const status = statusOf(agent);
        const guide = /^https:\/\//i.test(agent.installationUrl)
          ? agent.installationUrl
          : undefined;
        return (
          <CapabilityListItem
            key={agent.provider}
            name={externalAgentDisplay(agent).name}
            icon={<img src={agent.icon ?? externalAgentIcons[agent.provider]} alt="" />}
            focusKey={'external:' + agent.provider}
            link={{
              to: manageHref(agent),
              title: agent.message,
              onClick: (event) => {
                if (
                  event.button ||
                  event.metaKey ||
                  event.ctrlKey ||
                  event.shiftKey ||
                  event.altKey
                )
                  return;
                event.preventDefault();
                navigate(manageHref(agent), { state: context('external:' + agent.provider) });
              }
            }}
            status={
              <PluginCatalogStatus
                state={status}
                label={status.startsWith('local:') ? localAgentStatusLabel(status) : undefined}
              />
            }
            description={externalAgentDisplay(agent).description}
            meta={[copy('本机'), agent.connectionProtocol].filter(Boolean).join(' · ')}
            actions={
              <>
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
                        disabled:
                          !agent.installed ||
                          agent.state === 'disabled' ||
                          loadingHistory ||
                          catalog.loading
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
                          ),
                          { state: context('external:' + agent.provider) }
                        );
                      }
                      if (key === 'history') void history(agent);
                    }
                  }}
                >
                  <IconButton
                    label={copy('{{v0}}的更多操作', { v0: agent.name })}
                    icon={<MoreHorizontal size={16} />}
                    aria-haspopup="menu"
                  />
                </Dropdown>
                {agent.installed &&
                  !['unsupported', 'disabled', 'not-installed'].includes(agent.state) && (
                    <ExternalAgentListSwitch agent={agent} onChanged={checkConnections} />
                  )}
              </>
            }
          />
        );
      })}
    </CapabilityList>
  );
}
