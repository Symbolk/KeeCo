import { useInfiniteQuery } from '@tanstack/react-query';
import type { AppStoreUsage } from '@keeco/contracts';
import { Button } from '@keeco/components/basic';
import { appStoreApi } from '@keeco/shared/api/appStore';
import { interfaceCopy } from '@keeco/shared/interfaceCopy';
import { appStorePermissionLabel } from './appStoreLabels';
const copy = (value: string) => interfaceCopy(value);
type Record = AppStoreUsage['records'][number];
const outcomeLabels = {
  succeeded: '调用成功',
  failed: '调用失败',
  cancelled: '调用已取消',
  'external-unknown': '外部结果未知'
};
export function AppStoreUsageCalls({
  record,
  installationId,
  queryScope,
  snapshot,
  blocked
}: {
  record: Record;
  installationId: string;
  queryScope: string[];
  snapshot: number;
  blocked: boolean;
}) {
  const initial = record.calls!;
  const pages = useInfiniteQuery({
    queryKey: [
      ...queryScope,
      'installation',
      installationId,
      'usage-calls',
      record.id,
      record.runId,
      record.versionId,
      snapshot
    ],
    queryFn: async ({ signal, pageParam }) => {
      const result = await appStoreApi.usageCalls(installationId, record.runId, pageParam, signal);
      const next = result.records[0];
      if (
        !result.available ||
        result.records.length !== 1 ||
        next?.id !== record.id ||
        next.runId !== record.runId ||
        next.versionId !== record.versionId ||
        !next.calls
      )
        throw new Error(copy('调用记录归属已变化，请刷新使用记录。'));
      if (next.calls.more && next.calls.nextCursor === pageParam)
        throw new Error(copy('调用记录游标未前进，请刷新使用记录。'));
      return next.calls;
    },
    initialPageParam: undefined as string | undefined,
    initialData: { pages: [initial], pageParams: [undefined] },
    getNextPageParam: (page) => (page.more ? (page.nextCursor ?? undefined) : undefined),
    enabled: false,
    retry: false
  });
  const records = [
    ...new Map(
      pages.data.pages.flatMap((page) => page.records).map((call) => [call.callId, call])
    ).values()
  ];
  const last = pages.data.pages.at(-1)!;
  return (
    <section aria-label={copy('调用记录')}>
      <strong>{copy('调用记录')}</strong>
      {!records.length && <p>{copy('暂无已记录的调用。')}</p>}
      <ul className="app-store-usage-records">
        {records.map((call) => (
          <li key={call.callId}>
            <time dateTime={call.createdAt}>{new Date(call.createdAt).toLocaleString()}</time>
            <dl className="app-store-facts">
              <div>
                <dt>{copy('权限项')}</dt>
                <dd>{appStorePermissionLabel(call.capability)}</dd>
              </div>
              <div>
                <dt>{copy('调用状态')}</dt>
                <dd>{call.status}</dd>
              </div>
              <div>
                <dt>{copy('结果')}</dt>
                <dd>{copy(call.outcome ? outcomeLabels[call.outcome] : '结果尚未记录')}</dd>
              </div>
              <div>
                <dt>{copy('目的地')}</dt>
                <dd>{call.destination ?? copy('目的地未记录')}</dd>
              </div>
            </dl>
          </li>
        ))}
      </ul>
      {last.more && !last.nextCursor && (
        <p role="status">{copy('尚有更多调用记录，当前宿主暂不支持继续读取。')}</p>
      )}
      {pages.error && <p role="alert">{pages.error.message}</p>}
      {(pages.hasNextPage || pages.error) && (
        <Button
          type="text"
          disabled={blocked || pages.isFetching}
          loading={pages.isFetching}
          onClick={() => void pages.fetchNextPage()}
        >
          {copy(pages.error ? '重试读取调用' : '加载更多调用')}
        </Button>
      )}
    </section>
  );
}
