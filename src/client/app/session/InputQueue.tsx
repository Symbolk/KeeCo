import { useState } from 'react';
import { ListOrdered, Paperclip, Pencil, X } from 'lucide-react';
import type { SessionInputView } from './types';

function QueueRow({
  input,
  position,
  onWithdraw,
  onEdit
}: {
  input: SessionInputView;
  position: number;
  onWithdraw: (inputId: string) => Promise<void>;
  onEdit: (inputId: string, text: string) => Promise<void>;
}) {
  const [editing, setEditing] = useState(false);
  const [text, setText] = useState('');
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  const act = async (operation: () => Promise<void>) => {
    setPending(true);
    setError('');
    try {
      await operation();
      setEditing(false);
    } catch {
      setError('操作未完成，消息可能已开始执行。请刷新后重试。');
    } finally {
      setPending(false);
    }
  };
  return (
    <li className="sess-queue-row" data-status={input.status} data-editing={editing || undefined}>
      <span className="sess-queue-index" aria-hidden>
        {position}
      </span>
      {editing ? (
        <form
          className="sess-queue-editor"
          onSubmit={(event) => {
            event.preventDefault();
            if (text.trim() && !pending) void act(() => onEdit(input.id, text.trim()));
          }}
        >
          <textarea
            aria-label={`编辑排队消息 ${input.inputSeq}`}
            value={text}
            onChange={(event) => setText(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Escape') setEditing(false);
            }}
            disabled={pending}
            maxLength={100_000}
            autoFocus
          />
          <div className="sess-queue-actions">
            <button
              type="button"
              className="sess-dock-button"
              disabled={pending}
              onClick={() => setEditing(false)}
            >
              取消
            </button>
            <button
              type="submit"
              className="sess-dock-button"
              data-variant="primary"
              disabled={pending || !text.trim()}
            >
              保存
            </button>
          </div>
        </form>
      ) : (
        <>
          <div className="sess-queue-body">
            <span className="sess-queue-text">{input.text ?? `排队输入 #${input.inputSeq}`}</span>
            {input.attachmentVersionIds?.length ? (
              <small className="sess-queue-meta">
                <Paperclip size={11} aria-hidden /> {input.attachmentVersionIds.length} 个附件
              </small>
            ) : null}
          </div>
          <div className="sess-queue-actions">
            <button
              type="button"
              className="sess-queue-icon"
              aria-label={`编辑排队消息 ${input.inputSeq}`}
              title="编辑"
              disabled={pending || input.text === undefined}
              onClick={() => {
                setText(input.text ?? '');
                setEditing(true);
                setError('');
              }}
            >
              <Pencil size={13} aria-hidden />
            </button>
            <button
              type="button"
              className="sess-queue-icon"
              aria-label={`删除排队消息 ${input.inputSeq}`}
              title="删除"
              disabled={pending}
              onClick={() => void act(() => onWithdraw(input.id))}
            >
              <X size={14} aria-hidden />
            </button>
          </div>
        </>
      )}
      {error ? (
        <p className="sess-dock-error" role="alert">
          {error}
        </p>
      ) : null}
    </li>
  );
}

export default function InputQueue({
  queued,
  onWithdraw,
  onEdit
}: {
  queued: SessionInputView[];
  onWithdraw: (inputId: string) => Promise<void>;
  onEdit: (inputId: string, text: string) => Promise<void>;
}) {
  if (!queued.length) return null;
  return (
    <section className="sess-input-queue" aria-label="消息队列">
      <h3>
        <ListOrdered size={13} aria-hidden />
        排队中 · {queued.length}
        <small>当前执行结束后依次发送</small>
      </h3>
      <ol>
        {queued.map((input, index) => (
          <QueueRow
            key={input.id}
            input={input}
            position={index + 1}
            onWithdraw={onWithdraw}
            onEdit={onEdit}
          />
        ))}
      </ol>
    </section>
  );
}
