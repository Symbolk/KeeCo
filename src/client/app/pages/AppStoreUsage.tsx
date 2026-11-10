import { useInfiniteQuery } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { AppStoreUsageCalls } from './AppStoreUsageCalls';
import type { AppStoreUsage as Usage } from '@keeco/contracts';
import { Button, ContentState } from '@keeco/components/basic';
import { appStoreApi } from '@keeco/shared/api/appStore';
import { interfaceCopy } from '@keeco/shared/interfaceCopy';

const copy = (value: string) => interfaceCopy(value);
const evidenceGroups = [
  {
    kind: 'run-binding',
    label: '运行绑定',
    status: '运行状态',
    notice: '绑定不表示已发生模型或工具调用。'
  },
  {
    kind: 'application-declaration',
    label: '应用声明',
    status: '声明状态',
    notice: '声明不表示已派发调用。'
  },
  { kind: 'call-ledger', label: '调用账本', status: '调用状态', notice: null }
] as const;

export function AppStoreUsage({
  installationId,
  queryScope,
  version,
  unavailable = false
}: {
  installationId: string;
  queryScope: string[];
  version?: { id: string; label: string };
  unavailable?: boolean;
}) {
  const usage = useInfiniteQuery({
    queryKey: [...queryScope, 'installation', installationId, 'usage'],
    queryFn: ({ signal, pageParam }) => appStoreApi.usage(installationId, signal, pageParam),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (page: Usage) =>
      page.available ? (page.nextCursor ?? undefined) : undefined,
    enabled: !unavailable,
    retry: false
  });
  const records = [
    ...new Map(
      usage.data?.pages.flatMap((page) => page.records).map((record) => [record.id, record]) ?? []
    ).values()
  ];
  const available = usage.data?.pages.every((page) => page.available);
  return (
    <section className="app-store-section app-store-usage" aria-label={copy('使用记录')}>
      <h2>{copy('使用记录')}</h2>
      {unavailable ? (
        <ContentState title={copy('暂不能读取使用记录，请刷新安装状态。')} />
      ) : usage.isPending ? (
        <ContentState title={copy('读取使用记录')} busy />
      ) : available === false ? (
        <ContentState title={copy('此安装的使用记录暂不可用')} />
      ) : !usage.error && !records.length ? (
        <ContentState title={copy('暂无使用记录')} />
      ) : null}
      {evidenceGroups.map((group) => {
        const entries = records.filter((record) => record.evidence === group.kind);
        if (!entries.length) return null;
        return (
          <section
            className="app-store-usage-group"
            aria-label={copy(group.label)}
            key={group.kind}
          >
            <strong>{copy(group.label)}</strong>
            {group.notice && <p>{copy(group.notice)}</p>}
            <ul className="app-store-usage-records">
              {entries.map((record) => (
                <li key={record.id}>
                  <time dateTime={record.createdAt}>
                    {new Date(record.createdAt).toLocaleString()}
                  </time>
                  <dl className="app-store-facts">
                    <div>
                      <dt>{copy(group.status)}</dt>
                      <dd>{record.status}</dd>
                    </div>
                    {record.capability && (
                      <div>
                        <dt>{copy('权限项')}</dt>
                        <dd>{record.capability}</dd>
                      </div>
                    )}
                    <div>
                      <dt>{copy('版本')}</dt>
                      <dd>
                        {record.investigation
                          ? (record.investigation.versionLabel ?? copy('版本信息暂不可用'))
                          : record.versionId === version?.id
                            ? version.label
                            : copy('历史版本')}
                      </dd>
                    </div>
                    {record.investigation && (
                      <>
                        <div>
                          <dt>{copy('发起人')}</dt>
                          <dd>{copy('本机所有者')}</dd>
                        </div>
                        {record.investigation.agentId && (
                          <div>
                            <dt>{copy('执行智能体')}</dt>
                            <dd>{copy('名称暂不可用')}</dd>
                          </div>
                        )}
                        <div>
                          <dt>{copy('目的地')}</dt>
                          <dd>{record.investigation.destination ?? copy('目的地未记录')}</dd>
                        </div>
                      </>
                    )}
                  </dl>
                  {record.calls && (
                    <AppStoreUsageCalls
                      record={record}
                      installationId={installationId}
                      queryScope={queryScope}
                      snapshot={usage.dataUpdatedAt}
                      blocked={unavailable || !available || !!usage.error || usage.isFetching}
                    />
                  )}
                  {!unavailable &&
                    available &&
                    !usage.error &&
                    !usage.isFetching &&
                    record.investigation?.navigation &&
                    record.investigation.navigation.path ===
                      '/session/' + record.investigation.navigation.sessionId &&
                    /^\/session\/[0-9a-f-]+$/.test(record.investigation.navigation.path) && (
                      <Link to={record.investigation.navigation.path}>{copy('查看会话')}</Link>
                    )}
                </li>
              ))}
            </ul>
          </section>
        );
      })}
      {usage.error && (
        <ContentState
          title={copy(usage.isFetchNextPageError ? '后续记录读取失败' : '使用记录读取失败')}
          description={usage.error.message}
          tone="error"
          actions={
            <Button
              disabled={unavailable || usage.isFetching}
              onClick={() => {
                if (usage.isFetchNextPageError) void usage.fetchNextPage();
                else void usage.refetch();
              }}
            >
              {copy('重试读取')}
            </Button>
          }
        />
      )}
      <div className="app-store-install-buttons">
        {usage.hasNextPage && !usage.isFetchNextPageError && (
          <Button
            disabled={unavailable || usage.isFetching}
            loading={usage.isFetchingNextPage}
            onClick={() => void usage.fetchNextPage()}
          >
            {copy('加载更多')}
          </Button>
        )}
        {usage.data && !usage.error && (
          <Button
            type="text"
            disabled={unavailable || usage.isFetching}
            loading={usage.isFetching && !usage.isFetchingNextPage}
            onClick={() => void usage.refetch()}
          >
            {copy('刷新记录')}
          </Button>
        )}
      </div>
    </section>
  );
}
