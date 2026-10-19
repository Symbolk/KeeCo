import { Alert, Button, Skeleton } from '@keeco/components/basic';
import { useSelfProfile } from '@keeco/shared/hooks';
import { CloudOff, RefreshCw } from 'lucide-react';
import { describeExitPlanFailure, useExitPlan } from '../../shared/host/exitPlanView';
import './ProfileExitPlanSection.css';

/**
 * S14 product surface: the cloud-exit PLAN, read from A01's frozen route.
 *
 * This section never exits anything. It shows what the plan says would happen
 * so an operator can review it; no button here exports, deletes or seals. A
 * plan that cannot prove which domains are enumerated is refused whole, and a
 * missing route is reported as a deployment fact rather than an empty plan.
 */
export default function ProfileExitPlanSection() {
  const profile = useSelfProfile();
  // The route answers only for the caller's own tenant; `/api/v1/me` is the
  // only client-side source of that value, and the server rejects a mismatch.
  const tenantId = profile.data?.tenantId;
  const plan = useExitPlan(tenantId);
  const failure = plan.isError ? describeExitPlanFailure(plan.error) : null;

  return (
    <section className="profile-exit-plan" aria-label="退出云端计划">
      <header className="profile-exit-plan-heading">
        <h1>退出云端</h1>
        <Button
          type="text"
          icon={<RefreshCw size={16} />}
          loading={plan.isFetching}
          disabled={!tenantId}
          onClick={() => void plan.refetch()}
        >
          刷新计划
        </Button>
      </header>
      <p className="profile-exit-plan-intro">
        退出计划只描述各资源将被如何处理，不会执行导出、删除或封存。计划被阻断时也不会用不完整的事实给出「已完成」。
      </p>

      {profile.isPending ? (
        <Skeleton active paragraph={{ rows: 3 }} />
      ) : profile.isError || !tenantId ? (
        <Alert
          type="error"
          showIcon
          title="无法确定当前租户"
          description="退出计划只对当前登录会话自己的租户生成；读不到租户时不会发起请求。"
        />
      ) : plan.isPending ? (
        <Skeleton active paragraph={{ rows: 5 }} />
      ) : failure ? (
        <Alert type="error" showIcon title={failure.title} description={failure.description} />
      ) : (
        plan.data && (
          <>
            <section
              className="profile-exit-plan-summary"
              data-tone={plan.data.summary.tone}
              aria-label="退出计划状态"
            >
              <CloudOff size={20} aria-hidden />
              <div>
                <strong>{plan.data.summary.label}</strong>
                <small>{plan.data.summary.detail}</small>
              </div>
            </section>

            <dl className="profile-exit-plan-totals" aria-label="退出计划总量">
              <div>
                <dt>导出</dt>
                <dd>{plan.data.totals.export}</dd>
              </div>
              <div>
                <dt>仅保留引用</dt>
                <dd>{plan.data.totals.referenceOnly}</dd>
              </div>
              <div>
                <dt>不导出</dt>
                <dd>{plan.data.totals.notExported}</dd>
              </div>
              <div>
                <dt>字节</dt>
                <dd>{plan.data.totals.bytes}</dd>
              </div>
            </dl>

            {plan.data.uncovered.length > 0 && (
              <p className="profile-exit-plan-uncovered" aria-label="显式未覆盖">
                显式未覆盖：
                {plan.data.uncovered.map((entry) => entry.label).join('、')}
                。这些域未纳入本计划，不能据此认为没有对应数据。
              </p>
            )}

            {plan.data.documentBoundary && (
              <p className="profile-exit-plan-document-boundary" aria-label="文档域边界">
                {plan.data.documentBoundary.label}。{plan.data.documentBoundary.detail}
              </p>
            )}

            {plan.data.blockers.length > 0 && (
              <section aria-label="阻断项">
                <h2 className="profile-exit-plan-subheading">阻断项</h2>
                <ul className="profile-exit-plan-list">
                  {plan.data.blockers.map((blocker, index) => (
                    <li key={`${blocker.kind}-${blocker.scope}-${index}`}>
                      <strong>{blocker.label}</strong>
                      <small>
                        {blocker.scope} · {blocker.detail}
                      </small>
                    </li>
                  ))}
                </ul>
              </section>
            )}

            {plan.data.unsynced.length > 0 && (
              <section aria-label="未同步写入">
                <h2 className="profile-exit-plan-subheading">未同步写入</h2>
                <ul className="profile-exit-plan-list">
                  {plan.data.unsynced.map((entry) => (
                    <li key={entry.requestKey}>
                      <strong>{entry.label}</strong>
                    </li>
                  ))}
                </ul>
              </section>
            )}

            {plan.data.resources.length > 0 && (
              <section aria-label="资源处置">
                <h2 className="profile-exit-plan-subheading">资源处置</h2>
                <ul className="profile-exit-plan-list">
                  {plan.data.resources.map((resource) => (
                    <li key={`${resource.resourceKind}:${resource.resourceId}`}>
                      <strong>{resource.label}</strong>
                      <small>
                        {resource.resourceId}
                        {resource.requiresHandoff ? ' · 需先移交权威' : ''} · {resource.reason}
                      </small>
                    </li>
                  ))}
                </ul>
              </section>
            )}

            {plan.data.deletion.length > 0 && (
              <section aria-label="云端副本处置">
                <h2 className="profile-exit-plan-subheading">云端副本处置（未执行）</h2>
                <ul className="profile-exit-plan-list">
                  {plan.data.deletion.map((entry) => (
                    <li key={`${entry.resourceKind}:${entry.resourceId}`}>
                      <strong>{entry.label}</strong>
                      <small>
                        {entry.resourceKind} · {entry.resourceId}
                        {entry.reason === null ? '' : ` · ${entry.reason}`}
                      </small>
                    </li>
                  ))}
                </ul>
              </section>
            )}
          </>
        )
      )}
    </section>
  );
}
