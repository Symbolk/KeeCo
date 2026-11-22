import { StatusNotice } from '@keeco/components/basic/StatusNotice';
import { useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { Button } from '@keeco/components/basic';
import { ProPageContainer } from '@keeco/components/advanced';
import {
  observabilityAlertDisposalImplemented,
  type ObservabilityRiskTodo
} from '@keeco/shared/api';
import { ApiError, apiProblemCode } from '@keeco/shared/api/errors';
import { useCan } from '@keeco/shared/auth';
import { useObservabilitySummary, useRecordObservabilityAlertAction } from '@keeco/shared/hooks';
import { restoredManagementCapabilities } from '../../../shared/menu/restoredCapabilities';
import { rebaseAdminHref, tenantRoute, useAdminRouteQuery } from '../../routing';
import '@keeco/components/advanced/ConsolePolicy.css';

const unavailableStatus =
  restoredManagementCapabilities.find((item) => item.scope === 'tenant' && item.path === 'risks')
    ?.status ?? '当前无法查询或处理风险与待办。';

const statusLabels: Record<ObservabilityRiskTodo['status'], string> = {
  open: '待处理',
  processing: '处理中',
  review: '待复核',
  closed: '已关闭'
};

export type RiskTodoQueryPhase =
  'loading' | 'unavailable' | 'forbidden' | 'failed' | 'empty' | 'records';

/** A successful empty list is not the same fact as a missing query capability. */
export function classifyRiskTodoQuery(input: {
  error: ApiError | null;
  count: number | null;
}): RiskTodoQueryPhase {
  if (input.error?.status === 401 || input.error?.status === 403) return 'forbidden';
  if (input.count !== null) return input.count === 0 ? 'empty' : 'records';
  const error = input.error;
  if (!error) return 'loading';
  const problem = apiProblemCode(error);
  if (
    problem === 'business_operation_not_implemented' ||
    error.status === 404 ||
    error.status === 501
  ) {
    return 'unavailable';
  }
  return 'failed';
}

/** Disposal controls require both a real write route and the operator's permission. */
export function showRiskDisposalActions(input: {
  implemented: boolean;
  allowed: boolean;
  alertKey?: string;
  status?: ObservabilityRiskTodo['status'];
}): boolean {
  return (
    input.implemented &&
    input.allowed &&
    Boolean(input.alertKey?.trim()) &&
    input.status !== 'closed'
  );
}

export default function RiskTodoEntryPage({
  disposalImplemented = observabilityAlertDisposalImplemented
}: {
  /** Defaults to the live alert-action route. Tests pass the other branch. */
  disposalImplemented?: boolean;
}) {
  const { pathname } = useLocation();
  const { tid } = useAdminRouteQuery();
  const canDispose = useCan('quota.manage');
  const query = useObservabilitySummary('tenant');
  const record = useRecordObservabilityAlertAction('tenant');
  const [pendingKey, setPendingKey] = useState<string | null>(null);
  const [actionNote, setActionNote] = useState('');
  const home = rebaseAdminHref(tenantRoute(tid), pathname);
  const count = query.data ? query.data.riskTodos.length : null;
  const phase = classifyRiskTodoQuery({ error: query.error, count });
  const items = query.data?.riskTodos ?? [];

  const closeRisk = async (item: ObservabilityRiskTodo) => {
    if (!item.alertKey || pendingKey) return;
    setActionNote('');
    setPendingKey(item.key);
    try {
      await record.mutateAsync({ alertKey: item.alertKey, body: { action: 'close' } });
      setActionNote('处置已记录');
    } catch (error) {
      setActionNote(
        error instanceof ApiError && apiProblemCode(error) === 'business_operation_not_implemented'
          ? '当前无法记录处置。'
          : error instanceof ApiError
            ? error.message
            : '处置没有完成。'
      );
    } finally {
      setPendingKey(null);
    }
  };

  return (
    <ProPageContainer surface="admin">
      <div className="keeco-risk-entry">
        <header className="keeco-policy-header">
          <h1>风险与待办</h1>
          <Button
            type="text"
            color="primary"
            loading={query.isFetching}
            onClick={() => void query.refetch()}
          >
            刷新
          </Button>
        </header>
        {phase === 'loading' ? (
          <StatusNotice as="p" tone="loading" role="status" aria-busy="true">
            读取中
          </StatusNotice>
        ) : null}
        {phase === 'unavailable' ? (
          <StatusNotice as="div" tone="warning" className="keeco-policy-unavailable" role="status">
            <strong>暂不可用</strong>
            <p>{unavailableStatus}</p>
          </StatusNotice>
        ) : null}
        {phase === 'forbidden' ? (
          <StatusNotice as="p" tone="warning" role="status">
            无权查看风险与待办
          </StatusNotice>
        ) : null}
        {phase === 'failed' ? (
          <StatusNotice as="p" tone="error" role="alert">
            风险与待办读取失败
          </StatusNotice>
        ) : null}
        {phase === 'empty' ? (
          <StatusNotice as="p" tone="info" role="status">
            没有风险待办
          </StatusNotice>
        ) : null}
        {phase !== 'forbidden' && query.data && query.isError ? (
          <StatusNotice as="p" tone="error" role="alert">
            刷新失败，仍显示上次结果。
          </StatusNotice>
        ) : null}
        {phase === 'records' ? (
          <ul className="keeco-risk-list">
            {items.map((item) => {
              const offer = showRiskDisposalActions({
                implemented: disposalImplemented,
                allowed: canDispose,
                alertKey: item.alertKey,
                status: item.status
              });
              return (
                <li key={item.key}>
                  <strong>{item.title}</strong>
                  {statusLabels[item.status] ? <span>{statusLabels[item.status]}</span> : null}
                  {item.reason ? <p>{item.reason}</p> : null}
                  {offer ? (
                    <Button
                      type="text"
                      color="primary"
                      loading={pendingKey === item.key}
                      onClick={() => void closeRisk(item)}
                    >
                      关闭
                    </Button>
                  ) : null}
                </li>
              );
            })}
          </ul>
        ) : null}
        {actionNote ? (
          <StatusNotice as="p" tone="info" className="keeco-risk-note" role="status">
            {actionNote}
          </StatusNotice>
        ) : null}
        {phase === 'unavailable' || phase === 'forbidden' ? (
          <Link className="keeco-risk-home" to={home}>
            返回首页
          </Link>
        ) : null}
      </div>
    </ProPageContainer>
  );
}
