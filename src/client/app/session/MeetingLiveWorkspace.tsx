import { interfaceCopy, useInterfaceLanguage } from '@keeco/shared/interfaceCopy';
import { useId, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { Button } from '@keeco/components/basic/Controls';
import { formatMeetingClock } from '../pages/meetingTranscription';
import { meetingMarkdown, type MeetingPoint } from './meetingIntelligence';
import type { MeetingIntelligenceSnapshot } from './meetingIntelligenceController';

export function MeetingLiveWorkspace({
  snapshot,
  interim,
  modelAvailable,
  onRefresh,
  canNavigate
}: {
  snapshot: MeetingIntelligenceSnapshot;
  interim: string;
  modelAvailable: boolean;
  onRefresh: () => void;
  canNavigate: boolean;
}) {
  const interfaceLanguage = useInterfaceLanguage();
  void interfaceLanguage;
  const { draft, busy, error, storageError } = snapshot;
  const prefix = useId();
  const sources = useRef(new Map<number, HTMLLIElement>());
  const [selected, setSelected] = useState<number>();
  function reference(point: MeetingPoint) {
    return (
      <span className="sess-meeting-sources">
        {point.sources.map((position) => {
          const source = draft.sources[position - 1];
          return (
            <Button
              key={position}
              htmlType="button"
              aria-label={interfaceCopy('定位转写 {{v0}}', { v0: position })}
              onClick={() => {
                setSelected(position);
                sources.current
                  .get(position)
                  ?.scrollIntoView?.({ block: 'nearest', behavior: 'smooth' });
                sources.current.get(position)?.focus();
              }}
            >
              {source ? formatMeetingClock(source.elapsedMs) : position}
            </Button>
          );
        })}
      </span>
    );
  }
  function points(title: string, items: MeetingPoint[]) {
    return (
      <section className="sess-meeting-digest-section">
        <h5>{title}</h5>
        {items.length ? (
          <ul>
            {items.map((point, index) => (
              <li key={index}>
                <span>{point.text}</span>
                {'owner' in point ? (
                  <small>
                    {interfaceCopy('负责人：')}
                    {String(point.owner)}
                    {interfaceCopy(' · 期限：')}
                    {'due' in point ? String(point.due) : interfaceCopy('待确认')}
                  </small>
                ) : null}
                {reference(point)}
              </li>
            ))}
          </ul>
        ) : (
          <p className="sess-meeting-muted">{interfaceCopy('暂无已确认内容')}</p>
        )}
      </section>
    );
  }
  function download() {
    const url = URL.createObjectURL(
      new Blob([meetingMarkdown(draft)], { type: 'text/markdown;charset=utf-8' })
    );
    const link = document.createElement('a');
    link.href = url;
    link.download = '会议笔记与纪要.md';
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
  return (
    <div className="sess-meeting-live" aria-label={interfaceCopy('实时会议工作台')}>
      <div className="sess-meeting-recorder-actions">
        <span role="status">
          {busy
            ? interfaceCopy('AI 正在更新笔记与纪要…')
            : draft.finalized
              ? interfaceCopy('本次会议已整理为最终草案')
              : interfaceCopy('滚动整理')}
          {draft.revision ? interfaceCopy(' · 第 {{v0}} 版', { v0: draft.revision }) : ''}
          {interfaceCopy(' · 已整理 ')}
          {draft.processedThrough}/{draft.sources.length}
          {interfaceCopy(' 段')}
        </span>
        <Button
          htmlType="button"
          disabled={busy || !draft.sources.length || !modelAvailable}
          onClick={onRefresh}
        >
          {error ? interfaceCopy('重试整理') : interfaceCopy('立即更新')}
        </Button>
        <Button htmlType="button" disabled={!draft.sources.length} onClick={download}>
          {interfaceCopy('导出会议记录')}
        </Button>
        {draft.sessionId && canNavigate ? (
          <Link to={`/session/${draft.sessionId}`}>{interfaceCopy('查看整理会话')}</Link>
        ) : null}
      </div>
      {!modelAvailable ? (
        <p className="sess-meeting-muted">
          {interfaceCopy(
            '尚未选择可用的聊天模型。录音和转写仍可使用，选择模型后可补齐 AI 笔记与纪要。'
          )}
        </p>
      ) : (
        <p className="sess-meeting-muted">
          {interfaceCopy(
            '使用当前模型约每 15 秒融合新增转写。所有整理内容均为 AI 草案，可点击时间核对原文。'
          )}
        </p>
      )}
      {error ? <p role="alert">{error}</p> : null}
      {storageError ? <p role="alert">{storageError}</p> : null}
      <div className="sess-meeting-live-columns">
        <section aria-labelledby={`${prefix}-transcript`}>
          <h4 id={`${prefix}-transcript`}>{interfaceCopy('实时转写')}</h4>
          <ol className="sess-meeting-transcript">
            {draft.sources.map((source) => (
              <li
                key={source.position}
                tabIndex={-1}
                data-selected={selected === source.position || undefined}
                ref={(node) => {
                  if (node) sources.current.set(source.position, node);
                  else sources.current.delete(source.position);
                }}
              >
                <time>{formatMeetingClock(source.elapsedMs)}</time>
                <span>{source.text}</span>
              </li>
            ))}
          </ol>
          {interim ? (
            <p aria-label={interfaceCopy('会议实时转写')} className="sess-meeting-interim">
              {interim}
            </p>
          ) : null}
          {!draft.sources.length && !interim ? (
            <p className="sess-meeting-muted">
              {interfaceCopy('开始录音后，转写会逐句出现在这里。')}
            </p>
          ) : null}
        </section>
        <section aria-labelledby={`${prefix}-notes`}>
          <h4 id={`${prefix}-notes`}>{interfaceCopy('AI 实时笔记')}</h4>
          {points('讨论重点', draft.digest?.notes ?? [])}
        </section>
        <section aria-labelledby={`${prefix}-minutes`}>
          <h4 id={`${prefix}-minutes`}>{interfaceCopy('滚动纪要')}</h4>
          {points('会议概览', draft.digest?.overview ?? [])}
          {points('已确认决定', draft.digest?.decisions ?? [])}
          {points('行动项', draft.digest?.actions ?? [])}
          {points('待确认', draft.digest?.questions ?? [])}
        </section>
      </div>
    </div>
  );
}
