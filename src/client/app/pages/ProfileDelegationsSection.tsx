import { Alert, Button, Empty, Skeleton } from '@keeco/components/basic';
import { Coins, ListChecks, RefreshCw } from 'lucide-react';
import { useState } from 'react';
import {
  useDelegationBudget,
  useDelegations,
  type DelegationRow
} from '../../shared/host/delegationsStatus';
import './ProfileDelegationsSection.css';

/**
 * B/06a + D/06b product surface: the delegation list and one budget
 * reconciliation, both read directly from A01's frozen read routes.
 *
 * Nothing here is editable and nothing is derived: a delegation's state is
 * the record's own seven-value state, a cancel request is shown as a request,
 * a budget number is the ledger's own number (integers are cents), and a
 * reservation amount the wire does not carry is shown as absent.
 */
export default function ProfileDelegationsSection() {
  const [list, setList] = useState<'open' | 'recent'>('open');
  const [reference, setReference] = useState<string | null>(null);
  const query = useDelegations(true, list);
  const display = query.data;
  const budget = useDelegationBudget(reference);

  return (
    <section className="profile-delegations" aria-label="委托与预算">
      <header className="profile-delegations-heading">
        <h1>委托与预算</h1>
        <div className="profile-delegations-actions">
          <Button type="text" aria-pressed={list === 'open'} onClick={() => setList('open')}>
            进行中
          </Button>
          <Button type="text" aria-pressed={list === 'recent'} onClick={() => setList('recent')}>
            含回执
          </Button>
          <Button
            type="text"
            icon={<RefreshCw size={16} />}
            loading={query.isFetching}
            onClick={() => void query.refetch()}
          >
            刷新
          </Button>
        </div>
      </header>
      <p className="profile-delegations-intro">
        每一条委托都按它自己的记录显示状态；接单不等于完成，取消请求不等于已取消。预算数字来自账本原值，不做换算。
      </p>
      {query.isError && (
        <Alert
          type="error"
          showIcon
          title="委托记录暂时无法读取"
          description={query.error.message}
        />
      )}
      {query.isPending ? (
        <Skeleton active paragraph={{ rows: 4 }} />
      ) : display && display.total === 0 ? (
        <Empty
          image={Empty.PRESENTED_IMAGE_SIMPLE}
          description={list === 'open' ? '没有进行中的委托' : '没有最近的委托记录'}
        />
      ) : (
        display && (
          <ul className="profile-delegations-list">
            {display.rows.map((row) => (
              <DelegationListItem
                key={row.id}
                row={row}
                onShowBudget={
                  row.view.budgetReference === null
                    ? null
                    : () => setReference(row.view.budgetReference ?? null)
                }
              />
            ))}
          </ul>
        )
      )}
      {reference !== null && (
        <section className="profile-delegations-budget" aria-label="预算对照">
          <header>
            <h2>
              <Coins size={16} aria-hidden /> 预算 {reference}
            </h2>
            <Button type="text" size="small" onClick={() => setReference(null)}>
              收起
            </Button>
          </header>
          {budget.isPending ? (
            <Skeleton active paragraph={{ rows: 2 }} />
          ) : budget.isError || !budget.data ? (
            <Alert
              type="error"
              showIcon
              title="预算读数失败"
              description={budget.error?.message ?? '没有返回数据'}
            />
          ) : (
            <>
              <p className="profile-delegations-budget-line">
                <strong>{budget.data.label}</strong>
                <span>{budget.data.detail}</span>
              </p>
              <dl className="profile-delegations-budget-numbers">
                <div>
                  <dt>保守结算</dt>
                  <dd>{budget.data.numbers.settledCents} 分</dd>
                </div>
                <div>
                  <dt>实际账单</dt>
                  <dd>{budget.data.numbers.actualCents} 分</dd>
                </div>
                <div>
                  <dt>差额</dt>
                  <dd>{budget.data.numbers.deltaCents} 分</dd>
                </div>
                <div>
                  <dt>记录数</dt>
                  <dd>
                    保守 {budget.data.numbers.conservativeCount} · 实际{' '}
                    {budget.data.numbers.actualCount}
                  </dd>
                </div>
              </dl>
            </>
          )}
        </section>
      )}
    </section>
  );
}

function DelegationListItem({
  row,
  onShowBudget
}: {
  row: DelegationRow;
  onShowBudget: (() => void) | null;
}) {
  return (
    <li className="profile-delegation" aria-label={row.view.subjectLabel}>
      <span className="profile-delegation-icon">
        <ListChecks size={20} strokeWidth={1.5} aria-hidden />
      </span>
      <div className="profile-delegation-body">
        <strong>{row.summary.label}</strong>
        <small>{row.summary.detail}</small>
      </div>
      <div className="profile-delegation-side">
        {onShowBudget !== null && (
          <Button type="link" size="small" onClick={onShowBudget}>
            预算
          </Button>
        )}
      </div>
    </li>
  );
}
