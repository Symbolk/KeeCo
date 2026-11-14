import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Button, ContentState, Select } from '@keeco/components/basic';
import type { ModelUsageHistoryPage, ModelUsageHistoryQuery } from '@keeco/contracts/model-usage';
import { usageApi } from '@keeco/shared/api';
import { useAuth } from '@keeco/shared/auth';
import { authSubjectId } from '@keeco/shared/auth/subject';
import { useActiveTenantScope } from '@keeco/shared/api/tenantScope';
import { interfaceCopy, useInterfaceLanguage } from '@keeco/shared/interfaceCopy';
import { interfaceLocale } from '@keeco/shared/interfaceLocale';
import { formatDateTime } from '@keeco/shared/dateTime';

export function ModelUsageHistory({ active }: { active: boolean }) {
  useInterfaceLanguage();
  const { user } = useAuth();
  const tenant = useActiveTenantScope();
  const [filters, setFilters] = useState<Pick<ModelUsageHistoryQuery, 'provider' | 'model'>>({});
  const [pages, setPages] = useState<NonNullable<ModelUsageHistoryPage['next']>[]>([]);
  const params = { ...filters, ...pages.at(-1) };
  const history = useQuery({
    queryKey: [
      'usage',
      'self-history',
      user?.kind,
      authSubjectId(user),
      user?.tenantId,
      tenant,
      params
    ],
    queryFn: ({ signal }) => usageApi.selfHistory(params, signal),
    enabled: active && Boolean(user)
  });

  function changeFilters(next: typeof filters) {
    setFilters(next);
    setPages([]);
  }
  const data = history.data;
  const fallbackProvider = interfaceCopy('未记录供应商');
  const fallbackModel = interfaceCopy('未记录模型');
  const nextPage = data?.next;
  return (
    <section className="model-usage-history" aria-label={interfaceCopy('使用记录')}>
      <div className="model-usage-filters">
        <Select
          aria-label={interfaceCopy('供应商')}
          placeholder={interfaceCopy('全部供应商')}
          value={filters.provider}
          allowClear
          showSearch={{ optionFilterProp: 'label' }}
          options={data?.providers.map(({ value, label }) => ({
            value,
            label: label ?? fallbackProvider
          }))}
          onChange={(provider: string | undefined) => changeFilters({ provider })}
        />
        <Select
          aria-label={interfaceCopy('模型')}
          placeholder={interfaceCopy('全部模型')}
          value={filters.model}
          allowClear
          showSearch={{ optionFilterProp: 'label' }}
          options={data?.models.map(({ value, label }) => ({
            value,
            label: label ?? fallbackModel
          }))}
          onChange={(model: string | undefined) => changeFilters({ ...filters, model })}
        />
      </div>
      {history.isError ? (
        <ContentState
          tone="error"
          title={interfaceCopy('使用记录读取失败')}
          actions={<Button onClick={() => void history.refetch()}>{interfaceCopy('重试')}</Button>}
        />
      ) : !data ? (
        <ContentState busy title={interfaceCopy('正在读取用量')} />
      ) : data.rows.length === 0 ? (
        <ContentState
          title={interfaceCopy(
            filters.model !== undefined || filters.provider !== undefined
              ? '没有匹配的使用记录'
              : '暂无使用记录'
          )}
        />
      ) : (
        <div
          className="model-usage-scroll"
          role="region"
          aria-label={interfaceCopy('调用明细')}
          tabIndex={0}
        >
          <table>
            <thead>
              <tr>
                <th scope="col">{interfaceCopy('调用时间')}</th>
                <th scope="col">{interfaceCopy('模型与供应商')}</th>
                <th scope="col" className="model-usage-amount">
                  {interfaceCopy('Token 用量')}
                </th>
                <th scope="col" className="model-usage-amount">
                  {interfaceCopy('费用')}
                </th>
              </tr>
            </thead>
            <tbody>
              {data.rows.map((row) => (
                <tr key={row.id}>
                  <td>
                    <time dateTime={row.createdAt}>{formatDateTime(row.createdAt)}</time>
                  </td>
                  <td>
                    <strong>{row.modelLabel ?? fallbackModel}</strong>
                    <small>{row.providerLabel ?? fallbackProvider}</small>
                  </td>
                  <td className="model-usage-amount">
                    {row.totalTokens?.toLocaleString(interfaceLocale()) ?? interfaceCopy('未返回')}
                    <span className="model-usage-token-unit" aria-hidden>
                      {' '}
                      Token
                    </span>
                  </td>
                  <td className="model-usage-amount">
                    {row.costDecimal !== null && row.currency
                      ? row.costDecimal.replace(/(\.\d*?[1-9])0+$|\.0+$/, '$1') + ' ' + row.currency
                      : interfaceCopy('未计价')}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {(pages.length > 0 || nextPage) && (
        <div className="model-usage-paging">
          <Button disabled={!pages.length} onClick={() => setPages(pages.slice(0, -1))}>
            {interfaceCopy('上一页')}
          </Button>
          <Button disabled={!nextPage} onClick={() => nextPage && setPages([...pages, nextPage])}>
            {interfaceCopy('下一页')}
          </Button>
        </div>
      )}
    </section>
  );
}
