import { Disclosure } from '@keeco/components/basic/Disclosure';
import { Check, Settings2, TriangleAlert } from 'lucide-react';
import { useLocation, useNavigate } from 'react-router-dom';
import { interfaceCopy, useInterfaceLanguage } from '@keeco/shared/interfaceCopy';
import { useAgentExecutionResult } from '@keeco/plugins/sessions/client/hooks/executions';
import { Button, ContentState } from '@keeco/components/basic';
import { QueryState } from '@keeco/components/basic';
import { DocumentPreviewLink } from '@keeco/components/basic/DocumentPreviewLink';
import { formatScheduleCondition, type AutomationRunRecord } from './automationTaskModel';
import { executionTime, occurrenceTime, RunStatus } from './AutomationDirectory';
import { useAutomationUIHost } from './host';
import './AutomationResult.css';

export function AutomationRunDetail({
  run,
  agentName,
  taskPath
}: {
  run: AutomationRunRecord;
  agentName?: string;
  taskPath: string;
}) {
  useInterfaceLanguage();
  const location = useLocation();
  const navigate = useNavigate();
  const failed = run.status === 'failed';
  const sessionId = run.sessionId;
  return (
    <article className="automation-detail">
      <header className="automation-detail-header">
        <h2>{run.automationName}</h2>
        <div className="automation-detail-meta">
          {failed ? (
            <TriangleAlert size={16} aria-hidden />
          ) : run.status === 'succeeded' ? (
            <Check size={16} aria-hidden />
          ) : null}
          <RunStatus run={run} />
          <time dateTime={run.scheduledAt}>{occurrenceTime(run.scheduledAt)}</time>
        </div>
      </header>
      <section className="automation-detail-section">
        <h3>{interfaceCopy(failed ? '失败原因' : '运行摘要')}</h3>
        {failed || run.status === 'skipped' ? (
          <p>{run.reason || interfaceCopy('本次运行未记录具体原因。')}</p>
        ) : null}
        {run.executionId && run.status === 'succeeded' ? (
          <AutomationResult run={run} />
        ) : !failed && run.status !== 'skipped' && !sessionId ? (
          <p className="automation-muted">
            {interfaceCopy(
              run.status === 'succeeded'
                ? '本次任务没有生成可展示的内容'
                : '运行结束后可在这里查看结果。'
            )}
          </p>
        ) : null}
        {sessionId && (
          <Button
            variant="outlined"
            onClick={() =>
              navigate('/session/' + encodeURIComponent(sessionId), {
                state: { sessionReturnTo: location.pathname + location.search }
              })
            }
          >
            {interfaceCopy(run.pendingInteraction ? '前往处理' : '打开会话')}
          </Button>
        )}
        {failed && (
          <Button
            variant="outlined"
            icon={<Settings2 size={15} />}
            onClick={() => navigate(taskPath)}
          >
            {interfaceCopy('查看任务设置')}
          </Button>
        )}
      </section>
      <dl className="automation-detail-fields">
        {run.agentId && (
          <div>
            <dt>{interfaceCopy('执行智能体')}</dt>
            <dd>{agentName || interfaceCopy('智能体名称暂不可用')}</dd>
          </div>
        )}
        <div>
          <dt>{interfaceCopy('执行时间')}</dt>
          <dd>{executionTime(run)}</dd>
        </div>
        {run.frequency && (
          <div>
            <dt>{interfaceCopy('触发条件')}</dt>
            <dd>{formatScheduleCondition(run.frequency)}</dd>
          </div>
        )}
      </dl>
    </article>
  );
}

export function AutomationResult({ run }: { run: AutomationRunRecord }) {
  useInterfaceLanguage();
  const result = useAgentExecutionResult(run.executionId);
  return (
    <QueryState
      isLoading={result.isLoading}
      error={result.error}
      data={result.data}
      isEmpty={() => false}
      onRetry={() => void result.refetch()}
    >
      {(data) => {
        let payload: unknown = data.payload;
        if (typeof payload === 'string') {
          try {
            payload = JSON.parse(payload);
          } catch {
            /* Plain text result. */
          }
        }
        const text =
          payload && typeof payload === 'object' && !Array.isArray(payload)
            ? ['answer', 'output', 'content', 'text']
                .map((key) => (payload as Record<string, unknown>)[key])
                .find((value) => typeof value === 'string')
            : typeof payload === 'number' || typeof payload === 'boolean'
              ? String(payload)
              : payload;
        return (
          <div className="automation-result">
            {data.reports?.length ? (
              <ul className="automation-result-reports" aria-label={interfaceCopy('已保存的报告')}>
                {data.reports.map((report) => (
                  <li key={report.artifactId}>
                    <DocumentPreviewLink href={report.previewUrl} title={report.title} />
                    <a href={report.downloadUrl}>{interfaceCopy('下载报告')}</a>
                  </li>
                ))}
              </ul>
            ) : null}
            {typeof text === 'string' && text.trim() ? (
              <AutomationMessageText text={text} />
            ) : payload != null && typeof payload === 'object' ? (
              <Disclosure className="automation-result-original">
                <Disclosure.Summary>{interfaceCopy('查看原始结果')}</Disclosure.Summary>
                <pre>{JSON.stringify(payload, null, 2)}</pre>
              </Disclosure>
            ) : !data.reports?.length ? (
              <ContentState title={interfaceCopy('本次任务没有生成可展示的内容')} />
            ) : null}
          </div>
        );
      }}
    </QueryState>
  );
}

function AutomationMessageText({ text }: { text: string }) {
  const { MessageText } = useAutomationUIHost();
  return <MessageText text={text} />;
}
