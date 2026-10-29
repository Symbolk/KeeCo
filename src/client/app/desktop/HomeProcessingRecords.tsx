import { Link } from 'react-router-dom';
import { CheckCircle2, CircleAlert, Clock3, LoaderCircle } from 'lucide-react';
import { interfaceCopy, useInterfaceLanguage } from '@keeco/shared/interfaceCopy';
import { interfaceLocale } from '@keeco/shared/interfaceLocale';
import type { HomeProcessingSnapshot } from './homeDashboardData';
export function HomeProcessingRecords({
  snapshots,
  discovering = false
}: {
  snapshots: HomeProcessingSnapshot[];
  discovering?: boolean;
}) {
  useInterfaceLanguage();
  const records = [
    ...new Map(
      snapshots.flatMap((snapshot) => snapshot.records).map((record) => [record.sessionId, record])
    ).values()
  ];
  const counts = { completed: 0, reading: 0, waiting: 0, failed: 0 };
  for (const record of records) counts[record.status]++;
  const completed = counts.completed + counts.failed;
  const started = snapshots.map((snapshot) => snapshot.startedAt).sort()[0];
  const active = discovering || counts.reading + counts.waiting > 0;
  return (
    <section className="home-scan-records" aria-label={interfaceCopy('整理会话')}>
      <h2>{interfaceCopy('整理会话')}</h2>
      <div className="home-scan-meta">
        {started && (
          <span>
            {interfaceCopy('开始时间')}：
            {new Date(started).toLocaleString(interfaceLocale(), {
              month: 'long',
              day: 'numeric',
              hour: '2-digit',
              minute: '2-digit'
            })}
          </span>
        )}
        <span>
          {interfaceCopy('状态')}：
          <strong>
            {interfaceCopy(active ? '正在运行' : counts.failed ? '部分失败' : '已完成')}
          </strong>
        </span>
      </div>
      <p>
        {interfaceCopy('已处理 {{done}}/{{total}} 条', { done: completed, total: records.length })}
      </p>
      <progress
        className="home-scan-progress"
        max={records.length || 1}
        value={completed}
        aria-label={interfaceCopy('会话整理进度')}
      />
      <div className="home-scan-counts">
        <span>
          <CheckCircle2 size={18} aria-hidden />
          {interfaceCopy('已完成')} {counts.completed}
        </span>
        <span>
          <LoaderCircle size={18} aria-hidden />
          {interfaceCopy('处理中')} {counts.reading}
        </span>
        <span>
          <Clock3 size={18} aria-hidden />
          {interfaceCopy('等待')} {counts.waiting}
        </span>
        {!!counts.failed && (
          <span>
            <CircleAlert size={18} aria-hidden />
            {interfaceCopy('失败')} {counts.failed}
          </span>
        )}
      </div>
      <ol className="home-scan-list">
        {records.map((record, index) => {
          const Icon = {
            completed: CheckCircle2,
            reading: LoaderCircle,
            waiting: Clock3,
            failed: CircleAlert
          }[record.status];
          return (
            <li key={record.sessionId} data-status={record.status}>
              <span className="home-scan-index">{index + 1}</span>
              <Link to={`/session/${encodeURIComponent(record.sessionId)}`}>
                {record.title || interfaceCopy('未命名会话')}
              </Link>
              <span className="home-scan-result">
                <Icon size={17} aria-hidden />
                {interfaceCopy(
                  record.status === 'completed'
                    ? '已完成'
                    : record.status === 'reading'
                      ? '正在读取'
                      : record.status === 'failed'
                        ? '读取失败'
                        : '等待处理'
                )}
                {record.summary && ` · ${interfaceCopy(record.summary)}`}
              </span>
              <time dateTime={record.completedAt}>
                {record.completedAt
                  ? new Date(record.completedAt).toLocaleTimeString(interfaceLocale(), {
                      hour12: false
                    })
                  : '—'}
              </time>
            </li>
          );
        })}
      </ol>
    </section>
  );
}
