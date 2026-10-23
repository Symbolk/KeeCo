import { interfaceCopy, useInterfaceLanguage } from '@keeco/shared/interfaceCopy';
import type { ApiError } from '@keeco/shared/api';
import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { PanelsTopLeft } from 'lucide-react';
import { Button, CatalogBrowseControls, QueryState } from '@keeco/components/basic';
import { CatalogItem } from '@keeco/components/advanced';
import { MarketDetailLayout } from './MarketDetailLayout';
import { getGenuiCatalog } from '../genui/api';
import BaiduSearchCard from '@keeco/components/advanced/genui/BaiduSearchCard';
import A2uiSurface from '@keeco/components/advanced/genui/A2uiSurface';
import '../genui/genui.css';

export default function GenuiCatalogPage() {
  const interfaceLanguage = useInterfaceLanguage();
  void interfaceLanguage;
  const query = useQuery<Awaited<ReturnType<typeof getGenuiCatalog>>, ApiError>({
    queryKey: ['genui-catalog'],
    queryFn: getGenuiCatalog
  });
  const [params, setParams] = useSearchParams();
  const navigate = useNavigate();
  const [keyword, setKeyword] = useState('');
  const selected = params.get('protocol');
  const items = query.data?.items ?? [];
  const protocol = items.find((item) => `${item.protocol}@${item.version}` === selected);
  if (protocol)
    return (
      <MarketDetailLayout
        name={protocol.title}
        description={protocol.description}
        icon={<PanelsTopLeft size={30} />}
        status="已可用"
        tags={protocol.tags}
        onBack={() => setParams({})}
        actions={
          protocol.generation !== 'host-only' ? (
            <Button
              type="primary"
              onClick={() =>
                navigate('/session', {
                  state: {
                    launchPrompt: `请生成一张“${protocol.title}”交互卡片。${protocol.protocol === 'baidu.search' ? '让我可以修改关键词并在百度搜索，初始关键词为“生成式 UI”。' : '请按这个界面的用途生成与当前需要相关的内容。'}`
                  }
                })
              }
            >
              {interfaceCopy('在会话中使用')}
            </Button>
          ) : (
            <span>{interfaceCopy('由待授权操作触发')}</span>
          )
        }
        facts={[
          { label: interfaceCopy('提供方'), value: protocol.source },
          { label: interfaceCopy('协议'), value: protocol.protocol },
          { label: interfaceCopy('版本'), value: protocol.version },
          {
            label: interfaceCopy('生成方式'),
            value: protocol.generation === 'host-only' ? '受信执行请求' : '模型生成'
          },
          {
            label: interfaceCopy('交互方式'),
            value:
              protocol.interaction === 'external-navigation'
                ? '用户提交后打开外部页面'
                : '会话内交互'
          }
        ]}
        tabs={{
          items: [
            {
              key: 'overview',
              label: interfaceCopy('介绍'),
              children: (
                <div>
                  <p>{protocol.description}</p>
                  <p>
                    {interfaceCopy(
                      '模型根据协议生成内容，界面在会话消息中展示。社区来源的发布和安装能力将在后续开放。'
                    )}
                  </p>
                </div>
              )
            },
            {
              key: 'preview',
              label: interfaceCopy('交互预览'),
              children:
                protocol.generation === 'host-only' ? (
                  <p>
                    {interfaceCopy(
                      '执行中出现需要确认的操作时，会展示具体范围、原因及批准或拒绝按钮。此处不会创建授权请求。'
                    )}
                  </p>
                ) : protocol.protocol === 'baidu.search' ? (
                  <BaiduSearchCard query="生成式 UI" />
                ) : protocol.protocol === 'a2ui' ? (
                  <A2uiSurface
                    jsonl={String(protocol.example.data.jsonl)}
                    onAction={async () => {}}
                  />
                ) : (
                  <p>
                    {interfaceCopy(
                      '选择、自由回答与跳过会在会话卡片中呈现；预览不会提交个人信息。'
                    )}
                  </p>
                )
            },
            {
              key: 'contract',
              label: interfaceCopy('协议'),
              children: (
                <>
                  <p>{interfaceCopy('生成参数')}</p>
                  <pre className="genui-protocol-code">
                    {JSON.stringify(protocol.example, null, 2)}
                  </pre>
                  <p>{interfaceCopy('参数约束')}</p>
                  <pre className="genui-protocol-code">
                    {JSON.stringify(protocol.inputSchema, null, 2)}
                  </pre>
                </>
              )
            }
          ]
        }}
      />
    );
  return (
    <section className="genui-catalog" aria-label={interfaceCopy('GenUI 目录')}>
      <CatalogBrowseControls
        searchLabel="搜索 GenUI"
        searchPlaceholder={interfaceCopy('搜索交互界面、表单或协议')}
        searchValue={keyword}
        onSearchChange={setKeyword}
        filterLabel="来源"
        options={[{ value: 'all', label: interfaceCopy('全部') }]}
        value="all"
        onFilterChange={() => {}}
      />
      {selected && !query.isLoading && (
        <p role="status">{interfaceCopy('该协议当前不可用。请选择目录中的可用版本。')}</p>
      )}
      <QueryState
        isLoading={query.isLoading}
        error={query.error}
        data={items.filter((item) =>
          `${item.title} ${item.description} ${item.protocol}`
            .toLowerCase()
            .includes(keyword.toLowerCase())
        )}
        isEmpty={(data) => data.length === 0}
        emptyDescription="暂无匹配的 GenUI 协议"
        onRetry={() => void query.refetch()}
      >
        {(data) => (
          <div>
            {data.map((item) => (
              <CatalogItem
                key={`${item.protocol}@${item.version}`}
                item={{
                  title: item.title,
                  description: item.description,
                  icon: <PanelsTopLeft size={22} />,
                  source: item.source,
                  tags: item.tags,
                  meta: item.version
                }}
                onOpen={() => setParams({ protocol: `${item.protocol}@${item.version}` })}
              />
            ))}
          </div>
        )}
      </QueryState>
    </section>
  );
}
