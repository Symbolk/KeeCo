import { useSearchParams } from 'react-router-dom';
import { Button, ContentState, Grid } from '@keeco/components/basic';
import { DataTable, PageHeader, ProPageContainer } from '@keeco/components/advanced';
import { ManagementList } from '@keeco/components/advanced/ManagementList';
import { useAdminRouteQuery } from '../../routing';
import {
  displayRate,
  useExchangeRateRecords,
  type ExchangeRateRecord
} from './exchangeRateRecords';
import './ExchangeRatesPage.css';

const columns = [
  { title: '日期', key: 'rateDate', weight: 280 },
  { title: '基准币种', key: 'baseCurrency', weight: 256 },
  { title: '目标币种', key: 'quoteCurrency', weight: 192 },
  { title: '汇率', key: 'rateDecimal', weight: 240 },
  { title: '来源', key: 'source', weight: 184 }
] as const;
const recordKey = (row: ExchangeRateRecord) =>
  [row.baseCurrency, row.quoteCurrency, row.rateDate].join(':');
const valueOf = (row: ExchangeRateRecord, key: (typeof columns)[number]['key']) =>
  key === 'rateDecimal' ? displayRate(row.rateDecimal) : row[key];

export default function ExchangeRatesPage() {
  const { tid } = useAdminRouteQuery();
  const [params, setParams] = useSearchParams();
  const requested = Number(params.get('page') || 1);
  const page =
    Number.isSafeInteger(requested) && requested > 0 && requested <= 2147483647 ? requested : 1;
  const query = useExchangeRateRecords(tid, page);
  const compact = Grid.useBreakpoint().md === false;
  const { data: rows, pagination } = query.data ?? {};
  const changePage = (next: number) => {
    const updated = new URLSearchParams(params);
    if (next > 1) updated.set('page', String(next));
    else updated.delete('page');
    setParams(updated);
  };
  const refresh = () => void query.refetch();
  return (
    <ProPageContainer surface="admin">
      <ManagementList>
        <div className="keeco-exchange-rates">
          <PageHeader
            title="汇率管理"
            actions={
              <Button
                color="primary"
                type="text"
                onClick={refresh}
                loading={query.isFetching}
                disabled={!tid}
              >
                刷新
              </Button>
            }
          />
          {!tid ? (
            <ContentState tone="warning" title="未选择企业" />
          ) : query.error && !rows ? (
            <ContentState
              tone="error"
              title="汇率加载失败"
              description={query.error.message}
              actions={
                <Button onClick={refresh} loading={query.isFetching}>
                  重试
                </Button>
              }
            />
          ) : !rows ? (
            <ContentState busy title="正在读取汇率" />
          ) : (
            <>
              {query.error && (
                <ContentState
                  tone="error"
                  title="刷新失败，当前显示上次读取的记录"
                  description={query.error.message}
                  actions={
                    <Button onClick={refresh} loading={query.isFetching}>
                      重试
                    </Button>
                  }
                />
              )}
              {compact && rows.length ? (
                <ul className="keeco-exchange-records" aria-label="汇率记录">
                  {rows.map((row) => (
                    <li key={recordKey(row)}>
                      <dl>
                        {columns.map((col) => (
                          <div key={col.key}>
                            <dt>{col.title}</dt>
                            <dd>{valueOf(row, col.key)}</dd>
                          </div>
                        ))}
                      </dl>
                    </li>
                  ))}
                </ul>
              ) : (
                <DataTable<ExchangeRateRecord>
                  className="keeco-management-list-table keeco-exchange-table"
                  rowKey={recordKey}
                  dataSource={rows}
                  pagination={false}
                  tableLayout="fixed"
                  locale={{ emptyText: '暂无汇率记录' }}
                  columns={columns.map((col) => ({
                    title: col.title,
                    key: col.key,
                    width: (col.weight / 1152) * 100 + '%',
                    render: (_, row) => valueOf(row, col.key)
                  }))}
                />
              )}
              <p>1 单位基准币种 = 汇率 × 目标币种。此处查看已记录汇率。</p>
              {pagination && (
                <nav className="keeco-management-list-pagination" aria-label="汇率记录分页">
                  <span>共 {pagination.total} 条</span>
                  <span className="keeco-management-list-toolbar-spacer" />
                  <Button
                    type="text"
                    color="primary"
                    disabled={pagination.current <= 1}
                    onClick={() => changePage(pagination.current - 1)}
                  >
                    上一页
                  </Button>
                  <Button
                    type="text"
                    color="primary"
                    disabled={pagination.current * pagination.pageSize >= pagination.total}
                    onClick={() => changePage(pagination.current + 1)}
                  >
                    下一页
                  </Button>
                </nav>
              )}
            </>
          )}
        </div>
      </ManagementList>
    </ProPageContainer>
  );
}
