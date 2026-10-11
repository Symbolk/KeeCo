import { Button, Tabs } from 'antd';
import { Bot } from 'lucide-react';
import { ResourceDocument } from '../../shared/ui/resourceDocument/ResourceDocument';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { useAgentCatalog } from '@tlaic/shared/hooks';
import { ProPageContainer, QueryState } from '@tlaic/shared/ui';
import { formatFullDateTime, resolveAgentEffectiveProfile } from '@tlaic/shared/domain';
import { useSignedIn, GuestAccessEmpty } from '../guestAccess';
import { agentMentionNavigationState } from '../agentLaunchNavigation';
import { marketAgentEditorHref } from './marketRoutes';
import { MarketDetailLayout } from './MarketDetailLayout';

export default function MarketAgentDetailPage() {
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const signedIn = useSignedIn();
  const query = useAgentCatalog(undefined, { enabled: signedIn });
  const agent = query.data?.find((item) => item.id === params.get('id'));
  return (
    <ProPageContainer className="market-skill-detail-page" scrollable>
      <div className="market-skill-detail-shell">
        <QueryState
          data={agent}
          isLoading={signedIn && query.isLoading}
          error={query.error}
          isEmpty={(item) => !item}
          emptyDescription="没有找到该智能体"
          empty={!signedIn ? <GuestAccessEmpty description="登录后查看智能体" /> : undefined}
          onRetry={() => void query.refetch()}
        >
          {(item) => {
            const profile = resolveAgentEffectiveProfile(item);
            const plugins = [
              ...new Set([...(item.plugins ?? []), ...(item.availablePlugins ?? [])])
            ];
            const skills = item.availableSkills ?? [];
            return (
              <MarketDetailLayout
                name={profile.name}
                description={profile.subtitle}
                icon={
                  profile.avatarUrl ? (
                    <img
                      src={profile.avatarUrl}
                      alt=""
                      style={{ width: '100%', height: '100%', objectFit: 'cover' }}
                    />
                  ) : (
                    <Bot size={24} />
                  )
                }
                tags={profile.tags}
                onBack={() => navigate('/market/agents', { replace: true })}
                backLabel="返回智能体目录"
                facts={[
                  ...(item.publisher ? [{ label: '发布者', value: item.publisher }] : []),
                  ...(item.releaseVersion ? [{ label: '版本', value: item.releaseVersion }] : []),
                  { label: '来源', value: item.source || '当前工作区' },
                  {
                    label: '更新',
                    value: item.updatedAt ? formatFullDateTime(item.updatedAt) : '未提供'
                  }
                ]}
                actions={
                  <>
                    <Button
                      type="primary"
                      onClick={() =>
                        navigate('/session', {
                          state: agentMentionNavigationState({
                            id: item.id,
                            name: profile.name,
                            subtitle: profile.subtitle,
                            avatarUrl: profile.avatarUrl
                          })
                        })
                      }
                    >
                      使用智能体
                    </Button>
                    {item.listTags?.includes('mine') && item.agentDefinitionId && (
                      <Button
                        type="text"
                        onClick={() => navigate(marketAgentEditorHref(item.agentDefinitionId))}
                      >
                        编辑
                      </Button>
                    )}
                  </>
                }
              >
                <Tabs
                  className="market-skill-product-tabs"
                  items={[
                    {
                      key: 'overview',
                      label: '介绍',
                      children: (
                        <ResourceDocument
                          className="market-skill-overview"
                          markdown={profile.description || '发布者尚未提供详细介绍。'}
                          documentTitle={profile.name}
                        >
                          <h2>使用方式</h2>
                          <p>点击“使用智能体”后，在会话中描述任务并提供需要的资料。</p>
                        </ResourceDocument>
                      )
                    },
                    {
                      key: 'capabilities',
                      label: '能力与资源',
                      children: (
                        <ResourceDocument className="market-skill-overview" markdown="">
                          <h2>插件</h2>
                          {plugins.length ? (
                            <ul>
                              {plugins.map((value) => (
                                <li key={value}>{value}</li>
                              ))}
                            </ul>
                          ) : (
                            <p>当前目录未提供插件清单。</p>
                          )}
                          <h2>技能</h2>
                          {skills.length ? (
                            <ul>
                              {skills.map((value) => (
                                <li key={value}>{value}</li>
                              ))}
                            </ul>
                          ) : (
                            <p>当前目录未提供技能清单。</p>
                          )}
                        </ResourceDocument>
                      )
                    }
                  ]}
                />
              </MarketDetailLayout>
            );
          }}
        </QueryState>
      </div>
    </ProPageContainer>
  );
}
