import { ContentState } from '@keeco/components/basic/ContentState';
import { StatusNotice } from '@keeco/components/basic/StatusNotice';
import { spectrumIcons } from '@keeco/shared/icons/SpectrumIcon';
import { interfaceCopy, useInterfaceLanguage } from '@keeco/shared/interfaceCopy';
import { interfaceLocale } from '@keeco/shared/interfaceLocale';
import { Button as ControlButton } from '@keeco/components/basic/Controls';
import { ArrowUpRight, Clock3 } from 'lucide-react';
import { useLayoutEffect, useRef, useState } from 'react';
import type { CollaborationRunStatus } from '@keeco/shared/api';
import {
  HOME_CONTINUATION_UNMEASURED_CAPACITY,
  measureHomeContinuationCapacity
} from './collaborationHomeContinuationLayout';

export interface HomeCollaboration {
  id: string;
  collaborationId?: string;
  title: string;
  status: CollaborationRunStatus | 'launching' | 'idle' | 'unconfirmed';
  updatedAt?: string;
}

const statusLabels: Record<HomeCollaboration['status'], string> = {
  idle: '还没有消息',
  unconfirmed: '发送结果待确认',
  launching: '正在发起',
  received: '已接收',
  planning: '规划中',
  queued: '等待执行',
  running: '进行中',
  waiting_approval: '等待批准',
  waiting_input: '等待补充',
  pausing: '正在暂停',
  paused: '已暂停',
  interrupting: '正在中断',
  interrupted: '已中断',
  cancelling: '正在停止',
  cancelled: '已停止',
  succeeded: '已完成',
  partial: '部分完成',
  failed: '执行失败'
};

export function collaborationNeedsAttention(item: HomeCollaboration) {
  return item.status === 'waiting_approval' || item.status === 'waiting_input';
}

export function CollaborationHomeContinuation({
  items,
  onOpen,
  loading,
  failed,
  onRetry
}: {
  items: HomeCollaboration[];
  onOpen: (id: string) => void;
  loading?: boolean;
  failed?: boolean;
  onRetry: () => void;
}) {
  const interfaceLanguage = useInterfaceLanguage();
  void interfaceLanguage;
  const [filter, setFilter] = useState<'recent' | 'waiting'>('recent');
  const [capacity, setCapacity] = useState(HOME_CONTINUATION_UNMEASURED_CAPACITY);
  const sectionRef = useRef<HTMLElement>(null);
  const waiting = items.filter(collaborationNeedsAttention);
  const filtered = filter === 'waiting' ? waiting : items;
  const visible = filtered.slice(0, capacity);
  const canShowGrid = Boolean(!failed && !loading && filtered.length);

  useLayoutEffect(() => {
    const section = sectionRef.current;
    if (!section) return;
    const update = () => {
      const next = measureHomeContinuationCapacity(section);
      if (next == null) return;
      setCapacity((current) => (current === next ? current : next));
    };
    update();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(update);
    observer.observe(section);
    const grid = section.querySelector('.collaboration-home-task-grid');
    if (grid) observer.observe(grid);
    const parent = section.parentElement;
    if (parent) observer.observe(parent);
    window.addEventListener('resize', update);
    return () => {
      observer.disconnect();
      window.removeEventListener('resize', update);
    };
  }, [canShowGrid]);

  return (
    <section
      ref={sectionRef}
      className="collaboration-home-continuation"
      aria-label={interfaceCopy('继续处理')}
    >
      <header>
        <h2>
          <Clock3 size={17} aria-hidden />
          {interfaceCopy('继续处理')}
        </h2>
        <div className="tm-option-tags" role="group" aria-label={interfaceCopy('会话筛选')}>
          <ControlButton
            htmlType="button"
            aria-pressed={filter === 'recent'}
            onClick={() => setFilter('recent')}
          >
            {interfaceCopy('最近会话')}
          </ControlButton>
          <ControlButton
            htmlType="button"
            aria-pressed={filter === 'waiting'}
            onClick={() => setFilter('waiting')}
          >
            {interfaceCopy('等我确认 ')}
            {waiting.length || ''}
          </ControlButton>
        </div>
      </header>
      {failed ? (
        <StatusNotice as="p" tone="error" role="alert">
          {interfaceCopy('最近会话加载失败')}{' '}
          <ControlButton htmlType="button" onClick={onRetry}>
            {interfaceCopy('重新加载')}
          </ControlButton>
        </StatusNotice>
      ) : loading ? (
        <ContentState busy title={interfaceCopy('正在加载最近会话…')} />
      ) : filtered.length ? (
        <div className="collaboration-home-task-grid">
          {visible.map((item) => (
            <a
              href={
                item.collaborationId ? `/?cid=${encodeURIComponent(item.collaborationId)}` : '#'
              }
              className="collaboration-home-task"
              key={item.id}
              onClick={(event) => {
                if (
                  item.collaborationId &&
                  (event.metaKey ||
                    event.ctrlKey ||
                    event.shiftKey ||
                    event.altKey ||
                    event.button !== 0)
                )
                  return;
                event.preventDefault();
                onOpen(item.id);
              }}
            >
              <span className="collaboration-home-task-title">
                <spectrumIcons.chat size={24} aria-hidden />
                <strong>{item.title}</strong>
                <ArrowUpRight size={14} aria-hidden />
              </span>
              <span className="collaboration-home-task-foot">
                <time dateTime={item.updatedAt}>
                  {item.updatedAt && Number.isFinite(Date.parse(item.updatedAt))
                    ? new Date(item.updatedAt).toLocaleDateString(interfaceLocale(), {
                        month: 'short',
                        day: 'numeric'
                      })
                    : interfaceCopy('最近会话')}
                </time>
                <span className={collaborationNeedsAttention(item) ? 'is-waiting' : ''}>
                  {statusLabels[item.status]}
                </span>
              </span>
            </a>
          ))}
        </div>
      ) : (
        <p>
          {filter === 'waiting'
            ? interfaceCopy('当前没有等待你确认的任务')
            : interfaceCopy('在上方描述目标，开始第一个任务')}
        </p>
      )}
    </section>
  );
}
