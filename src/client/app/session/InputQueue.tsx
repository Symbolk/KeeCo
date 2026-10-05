/**
 * 统一 Session — InputQueue: server-admitted queue rows (US10; UX §4).
 * Rows show what the admission actually holds — 停止收敛前可撤回，认领后不可；
 * 草稿不等于发送。Withdrawal goes through control cancel_queued.
 */

import type { JSX } from 'react';

import { X } from 'lucide-react';
import type { SessionInputView } from './types';

interface InputQueueProps {
  queued: SessionInputView[];
  steers: SessionInputView[];
  onWithdraw: (inputId: string) => void;
}

export default function InputQueue({
  queued,
  steers,
  onWithdraw
}: InputQueueProps): JSX.Element | null {
  if (queued.length === 0 && steers.length === 0) return null;
  return (
    <section className="sess-input-queue" aria-label="排队与转向输入">
      {queued.length > 0 ? <h3>队列 · {queued.length}</h3> : null}
      {queued.map((input) => (
        <div key={input.id} className="sess-queue-row" data-status={input.status}>
          <span>排队输入 #{input.inputSeq}</span>
          <button
            type="button"
            className="sess-chip-button"
            aria-label={`撤回排队输入 ${input.inputSeq}`}
            onClick={() => onWithdraw(input.id)}
          >
            <X size={12} aria-hidden /> 撤回
          </button>
        </div>
      ))}
      {steers.length > 0 ? (
        <>
          <h3>待采纳转向 · {steers.length}</h3>
          {steers.map((input) => (
            <div key={input.id} className="sess-queue-row" data-status="steer_pending">
              <span>补充消息 {input.inputSeq} · 等待当前任务采纳</span>
            </div>
          ))}
        </>
      ) : null}
    </section>
  );
}
