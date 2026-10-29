import { Select } from '@keeco/components/basic';
import { Disclosure } from '@keeco/components/basic/Disclosure';
import { useEffect, useRef, useState } from 'react';
import type { BusinessWorkflowView } from '@keeco/contracts';
import { Button } from '@keeco/components/basic/Controls';
import { interfaceCopy, useInterfaceLanguage } from '@keeco/shared/interfaceCopy';
import { readBusinessWorkflow, exportBusinessWorkflow } from './businessWorkflowApi';
import './BusinessWorkflowPanel.css';

const statuses: Record<string, string> = {
  ready: '待执行',
  running: '执行中',
  blocked: '未执行',
  unknown: '执行结果待确认',
  unverified: '步骤结果未通过核验',
  awaiting_verification: '待核验业务结果',
  passed: '业务结果已核验',
  failed: '业务结果未通过核验',
  verified: '已核验',
  reconciled: '已核对',
  stopped: '已停止'
};
export default function BusinessWorkflowPanel({
  id,
  onTitle,
  onAsk
}: {
  id: string;
  onTitle: (title: string) => void;
  onAsk?: (text: string) => void;
}) {
  useInterfaceLanguage();
  const [data, setData] = useState<BusinessWorkflowView>();
  const [error, setError] = useState<string>();
  const [exportError, setExportError] = useState<string>();
  const [retry, setRetry] = useState(0);
  const [revision, setRevision] = useState<number>();
  const [exporting, setExporting] = useState(false);
  const exportController = useRef<AbortController | undefined>(undefined);
  const title = useRef(onTitle);
  title.current = onTitle;
  useEffect(() => {
    setData(undefined);
    setRevision(undefined);
    setError(undefined);
    setExportError(undefined);
    setExporting(false);
    return () => exportController.current?.abort();
  }, [id]);
  useEffect(() => {
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    const load = async () => {
      try {
        const result = await readBusinessWorkflow(id, controller.signal);
        if (controller.signal.aborted) return;
        setData(result.workflow);
        setError(undefined);
        title.current(result.workflow.name);
        timer = setTimeout(() => void load(), 2000);
      } catch (cause) {
        if (!controller.signal.aborted)
          setError(cause instanceof Error ? cause.message : interfaceCopy('无法读取能力草稿'));
      }
    };
    void load();
    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, [id, retry]);
  const current =
    data?.revisions.find((item) => item.revision === revision) ?? data?.revisions.at(-1);
  const executions = data?.executions.filter((item) => item.revision === current?.revision) ?? [];
  const download = async () => {
    if (!current || exporting) return;
    const controller = new AbortController();
    exportController.current = controller;
    setExporting(true);
    setExportError(undefined);
    try {
      const artifact = await exportBusinessWorkflow(id, current.revision, controller.signal);
      if (controller.signal.aborted) return;
      const url = URL.createObjectURL(
        new Blob([artifact.instruction], { type: 'text/markdown;charset=utf-8' })
      );
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.download = 'SKILL.md';
      anchor.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (cause) {
      if (!controller.signal.aborted)
        setExportError(cause instanceof Error ? cause.message : interfaceCopy('导出未完成'));
    } finally {
      if (!controller.signal.aborted) setExporting(false);
    }
  };
  return (
    <section className="business-workflow-panel" aria-label={interfaceCopy('能力草稿')}>
      {error && (
        <div role="alert">
          <p>{error}</p>
          <Button variant="text" onClick={() => setRetry((value) => value + 1)}>
            {interfaceCopy('重试')}
          </Button>
        </div>
      )}
      {!data ? (
        !error && <p role="status">{interfaceCopy('正在加载…')}</p>
      ) : (
        <>
          <div className="business-workflow-actions">
            {data.revisions.length > 0 && (
              <label>
                {interfaceCopy('版本')}{' '}
                <Select
                  aria-label={interfaceCopy('版本')}
                  value={current?.revision}
                  onChange={setRevision}
                  options={data.revisions.map((item) => ({
                    value: item.revision,
                    label: String(item.revision)
                  }))}
                />
              </label>
            )}
            {onAsk && (
              <Button
                variant="text"
                onClick={() =>
                  onAsk(
                    `请继续修改业务能力“${current?.name ?? data.name}”（草稿 ${data.id}${current ? `，版本 ${current.revision}` : ''}）：`
                  )
                }
              >
                {interfaceCopy('在会话中修改')}
              </Button>
            )}
            {executions.some((execution) => execution.status === 'passed') && (
              <Button variant="text" disabled={exporting} onClick={() => void download()}>
                {interfaceCopy(exporting ? '正在导出…' : '导出技能')}
              </Button>
            )}
          </div>
          {exportError && <p role="alert">{exportError}</p>}
          <p>{current?.goal ?? data.goal}</p>
          <a href={data.entryUrl} target="_blank" rel="noreferrer">
            {data.entryUrl}
          </a>
          {current ? (
            <>
              {current.parameters.length > 0 && (
                <>
                  <h3>{interfaceCopy('输入')}</h3>
                  <dl>
                    {current.parameters.map((parameter) => (
                      <div key={parameter.name}>
                        <dt>{parameter.name}</dt>
                        <dd>{parameter.description}</dd>
                      </div>
                    ))}
                  </dl>
                </>
              )}
              <h3>{interfaceCopy('操作步骤')}</h3>
              <ol>
                {current.steps.map((step, index) => (
                  <li key={step.key}>
                    <span>{step.title}</span>
                    <span>
                      {interfaceCopy(
                        statuses[
                          executions.at(-1)?.results.findLast((result) => result.step === step.key)
                            ?.status ?? ''
                        ] ??
                          (executions.at(-1)?.cursor === index &&
                          executions.at(-1)?.status === 'running'
                            ? '执行中'
                            : '待执行')
                      )}
                    </span>
                  </li>
                ))}
              </ol>
              <h3>{interfaceCopy('成功条件')}</h3>
              <ul>
                {current.criteria.map((text, index) => (
                  <li key={index}>{text}</li>
                ))}
              </ul>
              {current.warnings.includes('runtime_observations_only') && (
                <p>{interfaceCopy('分析依据：实际页面；未提供源码。')}</p>
              )}
              {current.warnings.includes('source_analysis_incomplete') && (
                <p>{interfaceCopy('部分源码未完整解析，请检查来源记录。')}</p>
              )}
            </>
          ) : (
            <p role="status">{interfaceCopy('尚未生成操作草稿')}</p>
          )}
          <h3>{interfaceCopy('验证结果')}</h3>
          {executions.length ? (
            executions.map((execution) => (
              <section key={execution.id} className="business-workflow-result">
                <p role="status">{interfaceCopy(statuses[execution.status] ?? execution.status)}</p>
                <dl>
                  {Object.entries(execution.inputs).map(([name, value]) => (
                    <div key={name}>
                      <dt>{name}</dt>
                      <dd>{value}</dd>
                    </div>
                  ))}
                </dl>
                {execution.results.flatMap((result, index) =>
                  result.output ? (
                    <pre key={index}>{JSON.stringify(result.output, null, 2)}</pre>
                  ) : (
                    []
                  )
                )}
                {execution.verification?.passed === false && (
                  <p>{interfaceCopy('实际结果与成功条件不一致，请在会话中检查并修订。')}</p>
                )}
                {['unknown', 'unverified'].includes(execution.status) && (
                  <p>{interfaceCopy('请先核对当前页面，避免重复提交。')}</p>
                )}
              </section>
            ))
          ) : (
            <p>{interfaceCopy('尚未验证')}</p>
          )}
          <h3>{interfaceCopy('分析依据')}</h3>
          {!data.analyses.length && <p>{interfaceCopy('等待页面观察')}</p>}
          {data.analyses.map((analysis, index) => (
            <Disclosure key={analysis.id}>
              <Disclosure.Summary>
                {interfaceCopy('页面观察')} {index + 1} · {analysis.origin}
              </Disclosure.Summary>
              <ul>
                {analysis.controls.map((control, n) => (
                  <li key={n}>
                    {control.name} · {control.role}
                  </li>
                ))}
              </ul>
              {analysis.sources.map((source) => (
                <div key={source.path}>
                  <p>{source.path}</p>
                  <ul>
                    {source.facts.map((fact, n) => (
                      <li key={n}>
                        {fact.line}: {fact.name} · {fact.kind}
                      </li>
                    ))}
                  </ul>
                  {source.diagnostics.length > 0 && <p>{interfaceCopy('此文件的分析不完整')}</p>}
                </div>
              ))}
            </Disclosure>
          ))}
        </>
      )}
    </section>
  );
}
