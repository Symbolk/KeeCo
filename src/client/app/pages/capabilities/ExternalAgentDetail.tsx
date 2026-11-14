import type { ExternalAgentAvailability } from '@keeco/contracts';
import { Button, ContentState, Switch } from '@keeco/components/basic';
import { Settings, MessageCircle } from 'lucide-react';
import { useSelfModels } from '@keeco/shared/hooks';
import { interfaceCopy as copy } from '@keeco/shared/interfaceCopy';
import { externalAgentIcons } from '@keeco/shared/assets/logos/coding-agents';
import { CapabilityDetailHeader } from './CapabilityDetailHeader';
import { agentDescriptions, agentStateLabels } from '../../permissions/externalAgentPresentation';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { apiGet, apiCommand } from '@keeco/shared/api/client';
import { useAuth } from '@keeco/shared/auth';
import { authSubjectId } from '@keeco/shared/auth/subject';
import { ExternalAgentModelSource } from '../../permissions/ExternalAgentModelSource';

export function ExternalAgentDetail({
  agent,
  management,
  checking,
  error,
  onManage,
  onDetails,
  onStart,
  onHistory,
  onRefresh
}: {
  agent: ExternalAgentAvailability;
  management: boolean;
  checking: boolean;
  error?: string;
  onManage(): void;
  onDetails(): void;
  onStart(): void;
  onHistory(): void;
  onRefresh(): void;
}) {
  const modelProvider =
    agent.provider === 'deepseek-harness' ||
    agent.provider === 'openclaw' ||
    agent.provider === 'hermes-agent'
      ? agent.provider
      : undefined;
  const models = useSelfModels({ enabled: management && !!modelProvider });
  const { user } = useAuth();
  const client = useQueryClient();
  const endpoint = `/api/v1/external-agents/${agent.provider}/enabled`;
  const key = ['external-agent-enabled', authSubjectId(user), agent.provider];
  const setting = useQuery({
    queryKey: key,
    enabled: management && agent.installed,
    queryFn: ({ signal }) => apiGet<{ enabled: boolean; revision: number }>(endpoint, { signal })
  });
  const toggle = useMutation({
    mutationFn: (enabled: boolean) =>
      apiCommand(endpoint, { enabled, revision: setting.data!.revision }),
    onSettled: async () => {
      await client.invalidateQueries({ queryKey: key });
      onRefresh();
    }
  });
  const info = (
    <dl className="capability-detail-facts">
      <div>
        <dt>{copy('运行位置')}</dt>
        <dd>{copy('本机')}</dd>
      </div>
      {agent.connectionProtocol && (
        <div>
          <dt>{copy('接入协议')}</dt>
          <dd>{agent.connectionProtocol}</dd>
        </div>
      )}
      <div>
        <dt>{copy('安装状态')}</dt>
        <dd>{copy(agent.installed ? '已安装' : '未安装')}</dd>
      </div>
      <div>
        <dt>{copy('连接状态')}</dt>
        <dd>{copy(checking ? '正在检查连接…' : agentStateLabels[agent.state])}</dd>
      </div>
      {/^https:\/\//i.test(agent.installationUrl) && (
        <div>
          <dt>{copy('使用文档')}</dt>
          <dd>
            <a href={agent.installationUrl} target="_blank" rel="noopener noreferrer">
              {copy('安装指南')}
            </a>
          </dd>
        </div>
      )}
    </dl>
  );
  return (
    <article className="capability-detail">
      <CapabilityDetailHeader
        name={agent.name}
        summary={copy(agentDescriptions[agent.provider])}
        logo={<img src={externalAgentIcons[agent.provider]} alt="" />}
        actions={
          management ? (
            <>
              <Button onClick={onDetails}>{copy('查看详情')}</Button>
              <Button loading={checking} onClick={onRefresh}>
                {copy('检查连接')}
              </Button>
            </>
          ) : (
            <>
              <Button icon={<Settings size={16} />} onClick={onManage}>
                {copy('管理')}
              </Button>
              {agent.available && !checking && (
                <Button type="primary" icon={<MessageCircle size={16} />} onClick={onStart}>
                  {copy('立即试用')}
                </Button>
              )}
            </>
          )
        }
      />
      {error && (
        <ContentState
          tone="error"
          title={copy(error)}
          actions={<Button onClick={onRefresh}>{copy('重试')}</Button>}
        />
      )}
      {management ? (
        <>
          <section className="capability-detail-section">
            {info}
            {agent.message && <p role="status">{agent.message}</p>}
          </section>
          {modelProvider && (
            <section className="capability-detail-section">
              <h2>{copy('模型设置')}</h2>
              <ExternalAgentModelSource
                provider={modelProvider}
                models={models.data ?? []}
                disabled={checking}
              />
            </section>
          )}
          {agent.installed && agent.state !== 'unsupported' && (
            <section className="capability-detail-section">
              <label>
                {copy('启用智能体')}{' '}
                <Switch
                  aria-label={copy('启用智能体')}
                  checked={setting.data?.enabled === true}
                  loading={toggle.isPending || setting.isPending}
                  disabled={!setting.data || setting.isError}
                  onChange={(enabled) => toggle.mutate(enabled)}
                />
              </label>
              {(setting.isError || toggle.isError) && (
                <ContentState
                  tone="error"
                  title={copy('智能体设置更新失败')}
                  actions={<Button onClick={() => void setting.refetch()}>{copy('重试')}</Button>}
                />
              )}
            </section>
          )}
        </>
      ) : (
        <>
          {agent.installed && (
            <div className="application-actions">
              <Button onClick={onHistory}>{copy('查看项目与会话')}</Button>
            </div>
          )}
          <section className="capability-detail-section">
            <h2>{copy('信息')}</h2>
            {info}
          </section>
        </>
      )}
    </article>
  );
}
