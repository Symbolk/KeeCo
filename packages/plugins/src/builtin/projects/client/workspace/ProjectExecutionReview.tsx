import { Disclosure } from '@keeco/components/basic/Disclosure';
import { interfaceCopy, useInterfaceLanguage } from '@keeco/shared/interfaceCopy';
import { interfaceLocale } from '@keeco/shared/interfaceLocale';
import { useEffect, useState } from 'react';
import { Button } from '@keeco/components/basic';
import {
  getProjectExecutions,
  type ProjectExecutionReview as Review
} from '@keeco/plugins/builtin/projects/client/projectApi';

export function ProjectExecutionReview({
  projectId,
  reload
}: {
  projectId: string;
  reload: number;
}) {
  useInterfaceLanguage();
  return <ExecutionHistory key={`${projectId}:${reload}`} projectId={projectId} />;
}

function ExecutionHistory({ projectId }: { projectId: string }) {
  useInterfaceLanguage();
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
          setError(cause instanceof Error ? cause.message : interfaceCopy('执行记录读取失败'));
      }
    };
    void read();
    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, [projectId, before, retry]);
  return (
    <section className="workspace-executions" aria-label={interfaceCopy('项目执行记录')}>
      <nav aria-label={interfaceCopy('执行记录分页')}>
        <Button
          disabled={!cursors.length}
          onClick={() => setCursors((values) => values.slice(0, -1))}
        >
          {interfaceCopy('较新记录')}
        </Button>
        <span>
          {interfaceCopy('第 ')}
          {cursors.length + 1} {interfaceCopy(' 页')}
        </span>
        <Button
          disabled={!review?.nextCursor || !!error}
          onClick={() => {
            if (review?.nextCursor)
              setCursors((values) =>
                values.at(-1) === review.nextCursor ? values : [...values, review.nextCursor!]
              );
          }}
        >
          {interfaceCopy('更早记录')}
        </Button>
      </nav>
      {error ? (
        <div>
          <p role="alert">{error}</p>
          <Button onClick={() => setRetry((value) => value + 1)}>{interfaceCopy('重试')}</Button>
        </div>
      ) : !review ? (
        <p role="status">{interfaceCopy('读取执行记录…')}</p>
      ) : (
        <>
          <p>{review.executionPolicy}</p>
          {!review.executions.length && (
            <p>
              {before
                ? interfaceCopy('没有更早的执行记录。')
                : interfaceCopy('还没有执行记录。可在项目会话中让智能体运行测试。')}
            </p>
          )}
          {review.executions.map((record) => (
            <article key={record.id}>
              <h3>
                <code>{record.command.map((part) => JSON.stringify(part)).join(' ')}</code>
              </h3>
              <p>
                <time dateTime={record.startedAt}>
                  {new Date(record.startedAt).toLocaleString(interfaceLocale())}
                </time>
                {' · '}
                {record.status === 'running'
                  ? interfaceCopy('执行中')
                  : record.status === 'interrupted'
                    ? interfaceCopy('已中断')
                    : record.status === 'failed'
                      ? interfaceCopy('执行失败')
                      : record.result?.timedOut
                        ? interfaceCopy('已超时')
                        : record.result?.canceled
                          ? interfaceCopy('已取消')
                          : interfaceCopy('退出码 {{v0}}', {
                              v0: record.result?.exitCode ?? interfaceCopy('未知')
                            })}
                {' · '}
                {record.sourceCurrent === true
                  ? interfaceCopy('对应当前源码')
                  : record.sourceCurrent === false
                    ? interfaceCopy('源码已变化，需要重新验证')
                    : interfaceCopy('旧记录未验证完整目录，需要重新验证')}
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
                  <p role="status">
                    {interfaceCopy('执行结果尚未完整同步，请在待恢复文件中核对冲突或遗漏内容。')}
                  </p>
                )}
              <Disclosure>
                <Disclosure.Summary>{interfaceCopy('执行依据')}</Disclosure.Summary>
                <p>
                  {interfaceCopy('记录 ID：')}
                  <code>{record.id}</code>
                </p>
                <p>
                  {interfaceCopy('工作目录：')}
                  {record.cwd || interfaceCopy('项目根目录')}
                </p>
                <p>
                  {interfaceCopy('源码摘要：')}
                  <code>{record.sourceDigest}</code>
                </p>
                {record.result && (
                  <p>
                    {interfaceCopy('运行时镜像：')}
                    <code>{record.result.image}</code> · {record.result.durationMs} ms
                  </p>
                )}
                {!!record.excluded.length && (
                  <p>
                    {interfaceCopy('未带入执行环境：')}
                    {record.excluded.join('、')}
                  </p>
                )}
                {record.result?.dependencySnapshot && (
                  <p>
                    {interfaceCopy('依赖环境：npm · ')}
                    {record.result.dependencySnapshot.root || interfaceCopy('项目根目录')}
                    <br />
                    <code>{record.result.dependencySnapshot.digest}</code>
                    <br />
                    {interfaceCopy('离线安装，安装生命周期脚本已关闭。')}
                  </p>
                )}
              </Disclosure>
              {(['stdout', 'stderr'] as const).map(
                (stream) =>
                  record.result?.[stream].text && (
                    <Disclosure key={stream} open>
                      <Disclosure.Summary>
                        {stream === 'stdout'
                          ? interfaceCopy('标准输出')
                          : interfaceCopy('错误输出')}
                        {record.result[stream].truncated ? interfaceCopy('（已截断）') : ''}
                      </Disclosure.Summary>
                      <pre
                        tabIndex={0}
                        aria-label={
                          stream === 'stdout'
                            ? interfaceCopy('标准输出内容')
                            : interfaceCopy('错误输出内容')
                        }
                      >
                        {record.result[stream].text}
                      </pre>
                    </Disclosure>
                  )
              )}
            </article>
          ))}
        </>
      )}
    </section>
  );
}
