import { useEffect, useState } from 'react';
import { getProjectExecutions, type ProjectExecutionReview as Review } from '../session/projectApi';

export function ProjectExecutionReview({
  projectId,
  reload
}: {
  projectId: string;
  reload: number;
}) {
  const [review, setReview] = useState<Review>();
  const [error, setError] = useState('');
  useEffect(() => {
    let active = true;
    setError('');
    setReview(undefined);
    void getProjectExecutions(projectId)
      .then((value) => {
        if (active) setReview(value);
      })
      .catch((cause) => {
        if (active) setError(cause instanceof Error ? cause.message : '执行记录读取失败');
      });
    return () => {
      active = false;
    };
  }, [projectId, reload]);
  if (error) return <p role="alert">{error}</p>;
  if (!review) return <p role="status">读取执行记录…</p>;
  return (
    <section className="workspace-executions" aria-label="项目执行记录">
      <p>{review.executionPolicy}</p>
      {!review.executions.length && <p>还没有执行记录。可在项目会话中让智能体运行测试。</p>}
      {review.executions.map((record) => (
        <article key={record.id}>
          <h3>
            <code>{record.command.map((part) => JSON.stringify(part)).join(' ')}</code>
          </h3>
          <p>
            <time dateTime={record.startedAt}>{new Date(record.startedAt).toLocaleString()}</time>
            {' · '}
            {record.status === 'running'
              ? '执行中'
              : record.status === 'interrupted'
                ? '已中断'
                : record.status === 'failed'
                  ? '执行失败'
                  : record.result?.timedOut
                    ? '已超时'
                    : record.result?.canceled
                      ? '已取消'
                      : `退出码 ${record.result?.exitCode ?? '未知'}`}
            {' · '}
            {record.sourceCurrent === true
              ? '对应当前源码'
              : record.sourceCurrent === false
                ? '源码已变化，需要重新验证'
                : '旧记录未验证完整目录，需要重新验证'}
          </p>
          {record.error && <p role="status">{record.error}</p>}
          {record.result?.workspace &&
            (record.result.workspace.scanTruncated ||
              [
                record.result.workspace.conflicts,
                record.result.workspace.rejected,
                record.result.workspace.skippedOversized,
                record.result.workspace.skippedInvalid
              ].some((entries) => entries.length > 0)) && (
              <p role="status">执行结果尚未完整同步，请在待恢复文件中核对冲突或遗漏内容。</p>
            )}
          <details>
            <summary>执行依据</summary>
            <p>工作目录：{record.cwd || '项目根目录'}</p>
            <p>
              源码摘要：<code>{record.sourceDigest}</code>
            </p>
            {record.result && (
              <p>
                运行时镜像：<code>{record.result.image}</code> · {record.result.durationMs} ms
              </p>
            )}
            {!!record.excluded.length && <p>未带入执行环境：{record.excluded.join('、')}</p>}
          </details>
          {(['stdout', 'stderr'] as const).map(
            (stream) =>
              record.result?.[stream].text && (
                <details key={stream} open>
                  <summary>
                    {stream === 'stdout' ? '标准输出' : '错误输出'}
                    {record.result[stream].truncated ? '（已截断）' : ''}
                  </summary>
                  <pre>{record.result[stream].text}</pre>
                </details>
              )
          )}
        </article>
      ))}
    </section>
  );
}
