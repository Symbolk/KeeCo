import type { AccountQuota } from '@keeco/shared/api';
import { Progress } from '@keeco/components/basic';
import { formatBillingPeriodRange } from '@keeco/components/advanced';
import { formatCost, formatTokens } from '@keeco/shared/domain';

export default function AccountQuotaSummary({
  data,
  hasError
}: {
  data?: AccountQuota[];
  hasError: boolean;
}) {
  if (hasError) return <p role="status">额度读取失败，请稍后重试</p>;
  if (!data) return <p role="status">正在读取额度</p>;
  if (!data.length) return <p>暂无企业成员额度；个人自配供应商不扣平台额度</p>;
  return (
    <div aria-label="各来源成员额度">
      {data.map((entry) => (
        <section key={entry.tenantId} aria-label={`${entry.tenantName}额度`}>
          <strong>
            {entry.tenantName} · {entry.kind === 'personal' ? '个人额度' : '成员额度'}
          </strong>
          {entry.status !== 'available' ? (
            <p role="status">
              {entry.status === 'authentication_required'
                ? '需完成企业认证后查看额度'
                : entry.status === 'not_configured'
                  ? '未设置成员额度'
                  : '额度暂时无法读取'}
            </p>
          ) : (
            <>
              {entry.quota.billingPeriod && (
                <p>账期 {formatBillingPeriodRange(entry.quota.billingPeriod)}</p>
              )}
              <QuotaAmount
                label="费用"
                used={entry.quota.usedCostCents}
                limit={entry.quota.costLimitCents}
                format={formatCost}
              />
              <div className="profile-quota-balances">
                <div>
                  <span>预占</span>
                  <strong
                    title={
                      entry.quota.reservedCost
                        ? `精确预占：￥${entry.quota.reservedCost}；展示金额按分分摊尾差`
                        : undefined
                    }
                  >
                    {entry.quota.reservedCostCents === undefined
                      ? '—'
                      : formatCost(entry.quota.reservedCostCents)}
                  </strong>
                </div>
                <div>
                  <span>可用额度</span>
                  <strong>
                    {entry.quota.availableCostCents === undefined
                      ? '—'
                      : entry.quota.availableCostCents === null
                        ? '未设上限'
                        : formatCost(entry.quota.availableCostCents)}
                  </strong>
                </div>
              </div>
              <QuotaAmount
                label="计入额度的 Token"
                used={entry.quota.usedTokens}
                limit={entry.quota.tokenLimit}
                format={formatTokens}
              />
            </>
          )}
        </section>
      ))}
    </div>
  );
}

function QuotaAmount({
  label,
  used,
  limit,
  format
}: {
  label: string;
  used: number;
  limit: number;
  format: (value: number) => string;
}) {
  return (
    <div className="profile-quota-line">
      <div>
        <span>{label} · 已用 / 额度</span>
      </div>
      <strong>
        {format(used)} / {limit > 0 ? format(limit) : '未设上限'}
      </strong>
      {limit > 0 && (
        <Progress
          percent={Math.min(100, Math.round((used / limit) * 100))}
          showInfo={false}
          size="small"
        />
      )}
    </div>
  );
}
