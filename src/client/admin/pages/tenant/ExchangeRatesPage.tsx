import { interfaceLocale } from '@keeco/shared/interfaceLocale';
import { App, Button, Card, Space, Typography } from '@keeco/components/basic';
import { RefreshCcw } from 'lucide-react';
import { DataTable } from '@keeco/components';
import { type ExchangeRate } from '@keeco/shared/api';
import { useExchangeRates, useSyncExchangeRate } from '@keeco/shared/hooks';
import '../shared/UsageQuotaPages.css';

const { Text } = Typography;

export default function ExchangeRatesPage() {
  const { message } = App.useApp();
  const exchangeRatesQuery = useExchangeRates(20);
  const syncExchangeRate = useSyncExchangeRate({
    onSuccess: (rate) => message.success(`美元汇率已同步：1 USD = ${rate.rate.toFixed(4)} CNY`),
    onError: (err) => message.error(err.message || '汇率同步失败')
  });
  const latestExchangeRate = exchangeRatesQuery.data?.[0];

  return (
    <Space
      className="usage-quota-page admin-ui-page exchange-rates-page"
      orientation="vertical"
      size="middle"
      style={{ width: '100%' }}
    >
      <Card
        className="panel"
        title="美元汇率"
        extra={
          <Button
            type="primary"
            icon={<RefreshCcw size={15} />}
            loading={syncExchangeRate.isPending}
            onClick={() => void syncExchangeRate.mutateAsync(undefined)}
          >
            同步今日汇率
          </Button>
        }
      >
        <Space orientation="vertical" size="middle" style={{ width: '100%' }}>
          <Text type="secondary">
            {latestExchangeRate
              ? `当前：1 USD = ${latestExchangeRate.rate.toFixed(4)} CNY（${formatDateTime(
                  latestExchangeRate.fetchedAt
                )}）`
              : '暂无汇率记录，可先同步今日汇率。'}
          </Text>
          <DataTable<ExchangeRate>
            rowKey="id"
            size="small"
            loading={exchangeRatesQuery.isLoading}
            pagination={false}
            dataSource={exchangeRatesQuery.data ?? []}
            columns={[
              {
                title: '日期',
                dataIndex: 'rateDate',
                render: (value: string) => shortDate(value)
              },
              {
                title: '汇率',
                dataIndex: 'rate',
                align: 'right' as const,
                render: (value: number) => value.toFixed(4)
              },
              { title: '来源', dataIndex: 'source' },
              {
                title: '同步时间',
                dataIndex: 'fetchedAt',
                render: (value: string) => formatDateTime(value)
              }
            ]}
          />
        </Space>
      </Card>
    </Space>
  );
}

function formatDateTime(value: string) {
  return new Date(value).toLocaleString(interfaceLocale(), { hour12: false });
}

function shortDate(value: string) {
  return new Date(value).toLocaleDateString(interfaceLocale(), {
    month: '2-digit',
    day: '2-digit'
  });
}
