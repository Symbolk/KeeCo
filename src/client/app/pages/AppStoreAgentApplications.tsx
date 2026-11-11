import { useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { ArrowLeft, ChevronRight } from 'lucide-react';
import { Button, ContentState, Tabs, Tag } from '@keeco/components/basic';
import { UnifiedSearchInput } from '@keeco/components/basic/UnifiedSearchInput';
import { ProPageContainer } from '@keeco/components/advanced/ProPageContainer';
import type { ExternalAgentAvailability } from '@keeco/contracts';
import { EXTERNAL_AGENT_DLP_NOTICE } from '@keeco/contracts';
import { useExternalAgents } from '@keeco/plugins/builtin/external-agents/client/hooks/useExternalAgents';
import { useAuth } from '@keeco/shared/auth';
import { authSubjectId } from '@keeco/shared/auth/subject';
import { useSelfModels } from '@keeco/shared/hooks';
import { interfaceCopy } from '@keeco/shared/interfaceCopy';
import { externalAgentIcons } from '@keeco/shared/assets/logos/coding-agents';
import { externalAgentOptions } from '../permissions/externalAgentPresentation';
import { ExternalAgentAccessDialog } from '../permissions/ExternalAgentAccessDialog';
import { agentMentionNavigationState } from '../agentLaunchNavigation';
import { AppStoreBrowseFilters } from './AppStoreBrowseFilters';
import { AppStoreNavigation } from './AppStoreNavigationView';
import { storeHref } from './appStoreNavigation';

const copy = (text: string) => interfaceCopy(text);
const states: Record<ExternalAgentAvailability['state'], string> = {
  'not-installed': '未安装',
  disabled: '已停用',
  unsupported: '当前接入方式不支持执行',
  'connection-required': '待连接',
  'configuration-required': '待配置',
  'login-required': '待登录',
  'authorization-required': '待授权',
  available: '可在会话中使用'
};
const authentication = {
  'not-checked': '未检查',
  'signed-out': '未登录',
  'signed-in': '已登录',
  configured: '已配置',
  error: '检查失败'
};

/** A host catalog projection, not a fabricated AppStoreItem or installation record. */
export function agentApplicationCanLaunch(agent: ExternalAgentAvailability) {
  return agent.installed && agent.available && agent.state === 'available';
}

function installationGuide(value: string) {
  try {
    const url = new URL(value);
    return url.protocol === 'https:' ? url.href : undefined;
  } catch {
    return undefined;
  }
}

export function AppStoreAgentApplications() {
  const { user } = useAuth();
  return <AgentApplications key={authSubjectId(user)} />;
}

function AgentApplications() {
  const { status } = useAuth();
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const catalog = useExternalAgents(status === 'authenticated');
  const provider = params.get('agentProvider');
  const agent = catalog.data?.agents.find((entry) => entry.provider === provider);
  const [authorizationOpen, setAuthorizationOpen] = useState(false);
  const needsModels =
    !!agent && ['deepseek-harness', 'openclaw', 'hermes-agent'].includes(agent.provider);
  const models = useSelfModels({
    enabled: authorizationOpen && needsModels && status === 'authenticated'
  });
  const search = params.get('search') ?? '';
  const matches = (name: string) => name.toLowerCase().includes(search.trim().toLowerCase());
  const agents = catalog.data?.agents.filter((entry) =>
    matches(`${entry.name} ${entry.aliases.join(' ')}`)
  );
  const ready = !!agent && agentApplicationCanLaunch(agent) && !catalog.loading && !catalog.error;
  const description = agent ? externalAgentOptions([agent], () => {})[0]?.description : undefined;
  const guide = agent ? installationGuide(agent.installationUrl) : undefined;
  const change = (values: Record<string, string | null>) => navigate(storeHref(params, values));
  const details = agent ? (
    <>
      <header className="app-store-detail-heading app-store-agent-heading">
        <img src={externalAgentIcons[agent.provider]} alt="" width={48} height={48} />
        <div>
          <h1>{agent.name}</h1>
          <p>{description}</p>
          <Tag>{copy('智能体')}</Tag>
        </div>
        <div className="app-store-agent-actions">
          {!agent.installed && guide && (
            <Button href={guide} target="_blank" rel="noopener noreferrer">
              {copy('查看安装说明')}
            </Button>
          )}
          <Button
            disabled={catalog.loading || !!catalog.error}
            onClick={() => setAuthorizationOpen(true)}
          >
            {copy('连接与授权')}
          </Button>
          <Button
            type="primary"
            disabled={!ready}
            onClick={() => {
              if (!agentApplicationCanLaunch(agent) || catalog.loading || catalog.error) return;
              navigate('/session', {
                state: agentMentionNavigationState({
                  id: `external:${agent.provider}`,
                  name: agent.name,
                  subtitle: description,
                  avatarUrl: externalAgentIcons[agent.provider]
                })
              });
            }}
          >
            {copy('在会话中使用')}
          </Button>
        </div>
      </header>
      <Tabs
        activeKey={params.get('tab') === 'connection' ? 'connection' : 'overview'}
        onChange={(tab) => change({ tab })}
        items={[
          {
            key: 'overview',
            label: copy('概览'),
            children: (
              <div className="app-store-detail-layout">
                <section className="app-store-section app-store-agent-overview">
                  <h2>{copy('关于此应用')}</h2>
                  <p>{description}</p>
                  <h2>{copy('在 KeeCo 中使用')}</h2>
                  <p>
                    {copy(
                      '连接完成后，可以在会话中选择此应用并描述任务。需要访问项目文件时，再选择目录并确认权限。'
                    )}
                  </p>
                  <div className="app-store-connection-status">
                    <h3>{copy(states[agent.state])}</h3>
                    <p>{agent.message}</p>
                    <Button onClick={() => void catalog.refresh()} loading={catalog.loading}>
                      {copy('重新检查')}
                    </Button>
                  </div>
                </section>
                <aside className="app-store-version-facts" aria-label={copy('本机运行状态')}>
                  <h2>{copy('使用条件')}</h2>
                  <dl>
                    <div>
                      <dt>{copy('程序')}</dt>
                      <dd>{copy(agent.installed ? '已检测到' : '未检测到')}</dd>
                    </div>
                    <div>
                      <dt>{copy('登录与配置')}</dt>
                      <dd>{copy(authentication[agent.authentication])}</dd>
                    </div>
                    <div>
                      <dt>{copy('任务执行')}</dt>
                      <dd>{copy(states[agent.state])}</dd>
                    </div>
                    <div>
                      <dt>{copy('项目范围')}</dt>
                      <dd>{copy('在会话中确认')}</dd>
                    </div>
                  </dl>
                  <p>{copy('应用的模型服务和文件访问权限可以分别管理。')}</p>
                </aside>
              </div>
            )
          },
          {
            key: 'connection',
            label: copy('连接与授权'),
            children: (
              <section className="app-store-section app-store-composition-detail">
                <h2>{copy(states[agent.state])}</h2>
                <p>{agent.message}</p>
                <p>
                  {copy(
                    '任务执行授权和项目目录授权分别管理。应用可用不意味着已获得任意文件访问权限。'
                  )}
                </p>
                {agent.modelContentPolicy?.dlp === 'not-covered' && (
                  <p>{copy(EXTERNAL_AGENT_DLP_NOTICE)}</p>
                )}
                {agent.modelContentPolicy?.modelAuthority === 'keeco-gateway' && (
                  <p>{copy('模型请求使用 KeeCo 模型网关；实际权限和可用模型以当前配置为准。')}</p>
                )}
                <Button onClick={() => void catalog.refresh()} loading={catalog.loading}>
                  {copy('重新检查')}
                </Button>
              </section>
            )
          }
        ]}
      />
    </>
  ) : null;
  return (
    <ProPageContainer className="app-store-page" scrollable>
      {provider && (
        <Button
          type="text"
          icon={<ArrowLeft size={16} />}
          onClick={() => {
            setAuthorizationOpen(false);
            change(provider ? { agentProvider: null, tab: null } : { section: null, tab: null });
          }}
        >
          {copy('返回应用列表')}
        </Button>
      )}
      {!provider && (
        <header className="app-store-heading">
          <div>
            <h1>{copy('应用商店')}</h1>
          </div>
        </header>
      )}
      <AppStoreNavigation params={params} active="discover" />
      {catalog.loading && <ContentState busy title={copy('正在检查应用状态')} />}
      {catalog.error && (
        <ContentState
          tone="error"
          title={copy('应用读取失败')}
          description={catalog.error}
          actions={<Button onClick={() => void catalog.refresh()}>{copy('重新检查')}</Button>}
        />
      )}
      {!catalog.data && !catalog.loading && !catalog.error && (
        <ContentState
          title={copy('当前宿主未提供智能体接入')}
          description={copy('请在提供外部智能体能力的桌面宿主中打开。')}
        />
      )}
      {provider ? (
        (details ??
        (catalog.data && !catalog.loading && <ContentState title={copy('当前宿主未提供此应用')} />))
      ) : (
        <>
          <div className="app-store-toolbar">
            <UnifiedSearchInput
              value={search}
              maxLength={200}
              placeholder={copy('搜索应用')}
              onChange={(value) => change({ search: value || null })}
            />
            <Button loading={catalog.loading} onClick={() => void catalog.refresh()}>
              {copy('重新检查')}
            </Button>
          </div>
          <AppStoreBrowseFilters params={params} />
          <div className="app-store-agent-list" aria-label={copy('应用列表')}>
            {agents?.map((entry) => (
              <Link
                className="app-store-agent-row"
                key={entry.provider}
                to={storeHref(params, {
                  section: 'agent-apps',
                  agentProvider: entry.provider,
                  tab: null
                })}
              >
                <img src={externalAgentIcons[entry.provider]} alt="" width={40} height={40} />
                <span className="app-store-agent-identity">
                  <strong>{entry.name}</strong>
                  <span>{externalAgentOptions([entry], () => {})[0]?.description}</span>
                </span>
                <span className="app-store-agent-state">
                  {copy(entry.installed ? '已检测到程序' : '未检测到程序')}
                  <br />
                  {copy(states[entry.state])}
                </span>
                <ChevronRight size={16} aria-hidden />
              </Link>
            ))}
          </div>
          {catalog.data && !agents?.length && !catalog.loading && (
            <ContentState title={copy('没有找到匹配的应用')} />
          )}
          {!!catalog.data?.pendingIntegrations?.some((entry) => matches(entry.name)) && (
            <section className="app-store-section">
              <h2>{copy('待适配的应用')}</h2>
              <p>{copy('当前仅提供安装检测，尚不能在会话中执行任务。')}</p>
              {catalog.data.pendingIntegrations
                .filter((entry) => matches(entry.name))
                .map((entry) => (
                  <p key={entry.provider}>
                    <strong>{entry.name}</strong> · {entry.message}
                  </p>
                ))}
            </section>
          )}
        </>
      )}
      {authorizationOpen && agent && (
        <ExternalAgentAccessDialog
          key={agent.provider}
          provider={agent.provider}
          agent={agent}
          loading={catalog.loading}
          error={catalog.error}
          models={models.data ?? []}
          onRefresh={catalog.refresh}
          onClose={() => setAuthorizationOpen(false)}
        />
      )}
    </ProPageContainer>
  );
}
