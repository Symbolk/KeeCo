import { Disclosure } from '@keeco/components/basic/Disclosure';
import { interfaceLocale } from '@keeco/shared/interfaceLocale';
import { interfaceCopy, useInterfaceLanguage } from '@keeco/shared/interfaceCopy';
import { useAgentExecutionResult } from '@keeco/plugins/builtin/sessions/client/hooks/executions';
import { ContentState, Modal } from '@keeco/components/basic';
import { QueryState } from '@keeco/components/basic';
import type { AutomationRunRecord } from './automationTaskModel';
import { useAutomationUIHost } from './host';
import './AutomationResult.css';

/**
 * The execution payload of one finished automation run, including saved HTML
 * reports. Shared by the runs list and the task detail page.
 */
export function AutomationResult({ run, onClose }: { run: AutomationRunRecord; onClose(): void }) {
  const interfaceLanguage = useInterfaceLanguage();
  void interfaceLanguage;
  const result = useAgentExecutionResult(run.executionId);
  return (
    <Modal
      open
      title={interfaceCopy('运行结果')}
      overlaySize="standard"
      footer={null}
      onCancel={onClose}
    >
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
              <header className="automation-result-heading">
                <h2>{run.automationName}</h2>
                <time dateTime={run.startedAt || run.scheduledAt}>
                  {new Date(run.startedAt || run.scheduledAt).toLocaleString(interfaceLocale())}
                </time>
              </header>
              {data.reports?.length ? (
                <ul
                  className="automation-result-reports"
                  aria-label={interfaceCopy('已保存的报告')}
                >
                  {data.reports.map((report) => (
                    <li key={report.artifactId}>
                      <a href={report.previewUrl} target="_blank" rel="noopener noreferrer">
                        {report.title}
                      </a>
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
    </Modal>
  );
}

function AutomationMessageText({ text }: { text: string }) {
  const { MessageText } = useAutomationUIHost();
  return <MessageText text={text} />;
}
