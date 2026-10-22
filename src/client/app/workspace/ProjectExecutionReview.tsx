import { useEffect, useState } from 'react';
import { Button } from '@keeco/components/basic';
import { getProjectExecutions, type ProjectExecutionReview as Review } from '../session/projectApi';

export function ProjectExecutionReview({
  projectId,
  reload
}: {
  projectId: string;
  reload: number;
}) {
  return <ExecutionHistory key={`${projectId}:${reload}`} projectId={projectId} />;
}

function ExecutionHistory({ projectId }: { projectId: string }) {
  const [cursors, setCursors] = useState<string[]>([]);
  const before = cursors.at(-1);
  const [review, setReview] = useState<Review>();
  const [error, setError] = useState('');
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    setError('');
    setReview(undefined);
    const read = async () => {
      try {
        const value = await getProjectExecutions(
          projectId,
          controller.signal,
          before ? { before } : {}
        );
        if (controller.signal.aborted) return;
        setReview(value);
        // Read again only after the previous request settles. Stop once the
        // observed command finishes; historical records need no polling.
        if (value.executions.some((record) => record.status === 'running'))
          timer = setTimeout(() => void read(), 3000);
      } catch (cause) {
        if (!controller.signal.aborted)
          setError(cause instanceof Error ? cause.message : '执行记录读取失败');
      }
    };
    void read();
    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, [projectId, before, retry]);
  return (
    <section className="workspace-executions" aria-label="项目执行记录">
      <nav aria-label="执行记录分页">
        <Button
          disabled={!cursors.length}
          onClick={() => setCursors((values) => values.slice(0, -1))}
        >
          较新记录
        </Button>
        <span>第 {cursors.length + 1} 页</span>
        <Button
          disabled={!review?.nextCursor || !!error}
          onClick={() => {
            if (review?.nextCursor)
              setCursors((values) =>
                values.at(-1) === review.nextCursor ? values : [...values, review.nextCursor!]
              );
          }}
        >
          更早记录
        </Button>
      </nav>
      {error ? (
        <div>
          <p role="alert">{error}</p>
          <Button onClick={() => setRetry((value) => value + 1)}>重试</Button>
        </div>
      ) : !review ? (
        <p role="status">读取执行记录…</p>
      ) : (
        <>
          <p>{review.executionPolicy}</p>
          {!review.executions.length && (
            <p>
              {before ? '没有更早的执行记录。' : '还没有执行记录。可在项目会话中让智能体运行测试。'}
            </p>
          )}
          {review.executions.map((record) => (
            <article key={record.id}>
              <h3>
                <code>{record.command.map((part) => JSON.stringify(part)).join(' ')}</code>
              </h3>
              <p>
                <time dateTime={record.startedAt}>
                  {new Date(record.startedAt).toLocaleString()}
                </time>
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
                <p>
                  记录 ID：<code>{record.id}</code>
                </p>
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
                {record.result?.dependencySnapshot && (
                  <p>
                    依赖环境：npm · {record.result.dependencySnapshot.root || '项目根目录'}
                    <br />
                    <code>{record.result.dependencySnapshot.digest}</code>
                    <br />
                    离线安装，安装生命周期脚本已关闭。
                  </p>
                )}
              </details>
              {(['stdout', 'stderr'] as const).map(
                (stream) =>
                  record.result?.[stream].text && (
                    <details key={stream} open>
                      <summary>
                        {stream === 'stdout' ? '标准输出' : '错误输出'}
                        {record.result[stream].truncated ? '（已截断）' : ''}
                      </summary>
                      <pre
                        tabIndex={0}
                        aria-label={stream === 'stdout' ? '标准输出内容' : '错误输出内容'}
                      >
                        {record.result[stream].text}
                      </pre>
                    </details>
                  )
              )}
            </article>
          ))}
        </>
      )}
    </section>
  );
}
