import { interfaceCopy } from '@keeco/shared/interfaceCopy';
import { interfaceLocale } from '@keeco/shared/interfaceLocale';
import { formatYuanByCurrency } from '@keeco/shared/format';
import type { UsageBreakdown } from '@keeco/shared/api';

export function ModelUsageLine({ row }: { row?: UsageBreakdown }) {
  if (!row) return <small>{interfaceCopy('近 30 天暂无统计记录')}</small>;
  const cost =
    row.pricingStatus === 'unpriced'
      ? interfaceCopy('未计价')
      : row.requestCount > 0 && row.unconvertedRequestCount === row.requestCount
        ? interfaceCopy('待折算')
        : formatYuanByCurrency(row.costByCurrency, Number(row.cost ?? row.costCents / 100));
  const incomplete =
    row.pricingStatus === 'partial' ||
    (Boolean(row.unconvertedRequestCount) && row.unconvertedRequestCount !== row.requestCount);
  return (
    <small>
      {interfaceCopy('近 30 天 · {{calls}} 次调用 · {{tokens}} tokens · {{cost}}', {
        calls: row.requestCount.toLocaleString(interfaceLocale()),
        tokens: row.totalTokens.toLocaleString(interfaceLocale()),
        cost
      })}
      {incomplete && ' · ' + interfaceCopy('部分费用待结算')}
      {Boolean(row.missingUsageRequestCount) && ' · ' + interfaceCopy('部分用量未返回')}
    </small>
  );
}
