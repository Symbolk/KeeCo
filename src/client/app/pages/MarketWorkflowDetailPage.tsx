import { interfaceCopy, useInterfaceLanguage } from '@keeco/shared/interfaceCopy';
import { Button } from '@keeco/components/basic';
import { Workflow as WorkflowIcon } from 'lucide-react';
import { ResourceDocument } from '@keeco/components/advanced/resourceDocument/ResourceDocument';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { useSelfWorkflows } from '@keeco/shared/hooks';
import { QueryState } from '@keeco/components/basic';
import { ProPageContainer } from '@keeco/components/advanced';
import { workflowNodeKindTitle } from '@keeco/shared/agent';
import { formatFullDateTime } from '@keeco/shared/domain';
import { GuestAccessEmpty, useSignedIn } from '../guestAccess';
import { marketWorkflowEditorHref } from './marketRoutes';
import { MarketDetailLayout } from './MarketDetailLayout';

export default function MarketWorkflowDetailPage() {
  useInterfaceLanguage();
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const signedIn = useSignedIn();
  const query = useSelfWorkflows({ enabled: signedIn });
  const workflow = query.data?.find((item) => item.id === params.get('id'));
  return (
    <ProPageContainer className="market-skill-detail-page" scrollable>
      <div className="market-skill-detail-shell">
        <QueryState
          layout="fill"
          emptyActions={<a href="/market/workflows">{interfaceCopy('返回工作流目录')}</a>}
          data={workflow}
          isLoading={signedIn && query.isLoading}
          error={query.error}
          isEmpty={(item) => !item}
          emptyDescription={interfaceCopy('没有找到该工作流')}
          empty={
            !signedIn ? (
              <GuestAccessEmpty description={interfaceCopy('登录后查看工作流')} />
            ) : undefined
          }
          onRetry={() => void query.refetch()}
        >
          {(item) => (
            <MarketDetailLayout
              name={item.name}
              icon={<WorkflowIcon size={24} />}
              tags={item.tags}
              onBack={() => navigate('/market/workflows', { replace: true })}
              backLabel={interfaceCopy('返回工作流目录')}
              status={
                item.releaseStatus === 'stable'
                  ? interfaceCopy('已发布')
                  : item.releaseStatus === 'beta' || item.releaseStatus === 'canary'
                    ? interfaceCopy('灰度中')
                    : interfaceCopy('未发布')
              }
              actions={
                <Button type="primary" onClick={() => navigate(marketWorkflowEditorHref(item.id))}>
                  {interfaceCopy('打开编排')}
                </Button>
              }
              facts={[
                { label: interfaceCopy('版本'), value: `v${item.version}` },
                { label: interfaceCopy('节点'), value: item.graph?.nodeCount ?? 0 },
                {
                  label: interfaceCopy('更新'),
                  value: item.updatedAt
                    ? formatFullDateTime(item.updatedAt)
                    : interfaceCopy('未提供')
                }
              ]}
              tabs={{
                items: [
                  {
                    key: 'overview',
                    label: interfaceCopy('介绍'),
                    children: (
                      <ResourceDocument
                        className="market-skill-overview"
                        markdown={item.description || interfaceCopy('作者尚未提供详细介绍。')}
                        documentTitle={item.name}
                      >
                        <h2>{interfaceCopy('使用方式')}</h2>
                        <p>
                          {interfaceCopy(
                            '打开编排查看节点、输入输出与执行条件，再按任务需要运行。'
                          )}
                        </p>
                      </ResourceDocument>
                    )
                  },
                  {
                    key: 'steps',
                    label: interfaceCopy('流程构成'),
                    children: (
                      <ResourceDocument className="market-skill-overview" markdown="">
                        {item.graph?.kinds.length ? (
                          <ul>
                            {item.graph.kinds.map((node) => (
                              <li key={node.kind}>
                                {workflowNodeKindTitle(node.kind)} · {node.count}{' '}
                                {interfaceCopy(' 个')}
                              </li>
                            ))}
                          </ul>
                        ) : (
                          <p>{interfaceCopy('此工作流尚未编排节点。')}</p>
                        )}
                        {Boolean(item.issueCount) && (
                          <p>
                            {interfaceCopy('有 ')}
                            {item.issueCount} {interfaceCopy(' 项需要在编排中检查。')}
                          </p>
                        )}
                      </ResourceDocument>
                    )
                  }
                ]
              }}
            />
          )}
        </QueryState>
      </div>
    </ProPageContainer>
  );
}
