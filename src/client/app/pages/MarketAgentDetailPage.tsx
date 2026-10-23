import { interfaceCopy, useInterfaceLanguage } from '@keeco/shared/interfaceCopy';
import { PrimaryActionButton } from '@keeco/components/basic';
import { Button } from '@keeco/components/basic';
import { Bot } from 'lucide-react';
import { ResourceDocument } from '@keeco/components/advanced/resourceDocument/ResourceDocument';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { useAgentCatalog } from '@keeco/shared/hooks';
import { QueryState } from '@keeco/components/basic';
import { ProPageContainer } from '@keeco/components/advanced';
import { formatFullDateTime, resolveAgentEffectiveProfile } from '@keeco/shared/domain';
import { useSignedIn, GuestAccessEmpty } from '../guestAccess';
import { agentMentionNavigationState } from '../agentLaunchNavigation';
import { marketAgentEditorHref } from './marketRoutes';
import { MarketAgentResources } from './MarketAgentResources';
import { MarketDetailLayout } from './MarketDetailLayout';

export default function MarketAgentDetailPage() {
  useInterfaceLanguage();
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const signedIn = useSignedIn();
  const query = useAgentCatalog(undefined, { enabled: signedIn });
  const agent = query.data?.find((item) => item.id === params.get('id'));
  return (
    <ProPageContainer className="market-skill-detail-page" scrollable>
      <div className="market-skill-detail-shell">
        <QueryState
          layout="fill"
          emptyActions={<a href="/market/agents">{interfaceCopy('返回智能体目录')}</a>}
          data={agent}
          isLoading={signedIn && query.isLoading}
          error={query.error}
          isEmpty={(item) => !item}
          emptyDescription={interfaceCopy('没有找到该智能体')}
          empty={
            !signedIn ? (
              <GuestAccessEmpty description={interfaceCopy('登录后查看智能体')} />
            ) : undefined
          }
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
                enterpriseProvided={item.enterpriseProvided}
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
                backLabel={interfaceCopy('返回智能体目录')}
                facts={[
                  ...(item.publisher
                    ? [{ label: interfaceCopy('发布者'), value: item.publisher }]
                    : []),
                  ...(item.releaseVersion
                    ? [{ label: interfaceCopy('版本'), value: item.releaseVersion }]
                    : []),
                  {
                    label: interfaceCopy('来源'),
                    value: item.source || interfaceCopy('当前工作区')
                  },
                  {
                    label: interfaceCopy('更新'),
                    value: item.updatedAt
                      ? formatFullDateTime(item.updatedAt)
                      : interfaceCopy('未提供')
                  }
                ]}
                actions={
                  <>
                    <PrimaryActionButton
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
                      {interfaceCopy('使用智能体')}
                    </PrimaryActionButton>
                    {item.listTags?.includes('mine') && item.agentDefinitionId && (
                      <Button
                        type="text"
                        onClick={() => navigate(marketAgentEditorHref(item.agentDefinitionId))}
                      >
                        {interfaceCopy('编辑')}
                      </Button>
                    )}
                  </>
                }
                tabs={{
                  activeKey: params.get('tab') || 'overview',
                  onChange: (key) => {
                    const next = new URLSearchParams(params);
                    next.set('tab', key);
                    setParams(next, { replace: true });
                  },
                  items: [
                    {
                      key: 'overview',
                      label: interfaceCopy('介绍'),
                      children: (
                        <ResourceDocument
                          className="market-skill-overview"
                          markdown={
                            profile.description || interfaceCopy('发布者尚未提供详细介绍。')
                          }
                          documentTitle={profile.name}
                        >
                          <h2>{interfaceCopy('使用方式')}</h2>
                          <p>
                            {interfaceCopy(
                              '点击“使用智能体”后，在会话中描述任务并提供需要的资料。'
                            )}
                          </p>
                        </ResourceDocument>
                      )
                    },
                    {
                      key: 'capabilities',
                      label: interfaceCopy('能力与资源'),
                      children: <MarketAgentResources plugins={plugins} skills={skills} />
                    }
                  ]
                }}
              />
            );
          }}
        </QueryState>
      </div>
    </ProPageContainer>
  );
}
