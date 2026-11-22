import { StatusNotice } from '@keeco/components/basic/StatusNotice';
import { interfaceCopy, useInterfaceLanguage } from '@keeco/shared/interfaceCopy';
import { IconButton } from '@keeco/components/basic';
import { ConfirmActionButton } from '@keeco/components/basic/ConfirmActionButton';
import { Button as ControlButton } from '@keeco/components/basic/Controls';
import { MultilineInput } from '@keeco/components/basic/TextFields';
import { SaveButton } from '@keeco/components/basic/Controls';
import { useState } from 'react';
import { ListOrdered, Paperclip, Pencil, X } from 'lucide-react';
import type { SessionInputView } from './types';

function QueueRow({
  input,
  position,
  onWithdraw,
  onEdit,
  readOnly = false,
  canWithdraw = !readOnly
}: {
  input: SessionInputView;
  position: number;
  onWithdraw: (inputId: string) => Promise<void>;
  onEdit: (inputId: string, text: string) => Promise<void>;
  readOnly?: boolean;
  canWithdraw?: boolean;
}) {
  useInterfaceLanguage();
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
      setError(interfaceCopy('操作未完成，消息可能已开始执行。请刷新后重试。'));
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
          <MultilineInput
            aria-label={interfaceCopy('编辑排队消息 {{v0}}', { v0: input.inputSeq })}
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
            <ControlButton
              htmlType="button"
              className="sess-dock-button"
              disabled={pending}
              onClick={() => setEditing(false)}
            >
              {interfaceCopy('取消')}
            </ControlButton>
            <SaveButton
              htmlType="submit"

              variant="solid"
              disabled={pending || !text.trim()}
            >
              {interfaceCopy('保存')}
            </SaveButton>
          </div>
        </form>
      ) : (
        <>
          <div className="sess-queue-body">
            <span className="sess-queue-text">
              {input.text ?? interfaceCopy('排队输入 #{{v0}}', { v0: input.inputSeq })}
            </span>
            {input.status === 'queued' &&
            /^delivery_attempt_\d+:delivery_unavailable$/.test(input.blockedReason ?? '') ? (
              <StatusNotice as="small" tone="warning" className="sess-queue-meta" role="status">
                {interfaceCopy('服务暂时不可用，消息已保留，正在等待重试。')}
              </StatusNotice>
            ) : null}
            {input.attachmentVersionIds?.length ? (
              <small className="sess-queue-meta">
                <Paperclip size={11} aria-hidden /> {input.attachmentVersionIds.length}{' '}
                {interfaceCopy(' 个附件')}
              </small>
            ) : null}
          </div>
          {(!readOnly || canWithdraw) && (
            <div className="sess-queue-actions">
              {!readOnly && input.status === 'queued' && (
                <IconButton
                  htmlType="button"
                  label={interfaceCopy('编辑排队消息 {{v0}}', { v0: input.inputSeq })}
                  title={interfaceCopy('编辑')}
                  disabled={pending || input.text === undefined}
                  onClick={() => {
                    setText(input.text ?? '');
                    setEditing(true);
                    setError('');
                  }}
                  size="small"
                  icon={<Pencil size={13} aria-hidden />}
                />
              )}
              {canWithdraw && (
                <ConfirmActionButton
                  htmlType="button"
                  aria-label={interfaceCopy('删除排队消息 {{v0}}', { v0: input.inputSeq })}
                  title={interfaceCopy('删除')}
                  disabled={pending}
                  onConfirm={() => act(() => onWithdraw(input.id))}
                  size="small"
                  icon={<X size={14} aria-hidden />}
                />
              )}
            </div>
          )}
        </>
      )}
      {error ? (
        <StatusNotice as="p" tone="error" className="sess-dock-error" role="alert">
          {error}
        </StatusNotice>
      ) : null}
    </li>
  );
}

export default function InputQueue({
  queued,
  rejected = [],
  continuationPending = false,
  onRetry,
  onWithdraw,
  onEdit,
  paused = false,
  running = false,
  onPause,
  onResume,
  readOnly = false
}: {
  queued: SessionInputView[];
  continuationPending?: boolean;
  rejected?: SessionInputView[];
  onRetry?: (input: SessionInputView) => void;
  onWithdraw: (inputId: string) => Promise<void>;
  onEdit: (inputId: string, text: string) => Promise<void>;
  readOnly?: boolean;
  paused?: boolean;
  running?: boolean;
  onPause?: () => Promise<void>;
  onResume?: () => Promise<void>;
}) {
  useInterfaceLanguage();
  const [controlling, setControlling] = useState(false);
  const [controlError, setControlError] = useState('');
  const control = paused ? onResume : onPause;
  const pausedContinuation = continuationPending && paused;
  if (!queued.length && !rejected.length && !pausedContinuation) return null;
  return (
    <section className="sess-input-queue" aria-label={interfaceCopy('消息队列')}>
      {(queued.length > 0 || pausedContinuation) && (
        <h3>
          <ListOrdered size={13} aria-hidden />
          {paused ? interfaceCopy('已暂停') : interfaceCopy('排队中')}
          {queued.length > 0 ? ` · ${queued.length}` : ''}
          {queued.length > 0 && (
            <small>
              {paused
                ? interfaceCopy('发送消息或继续后依次处理')
                : running
                  ? interfaceCopy('当前执行结束后依次处理')
                  : interfaceCopy('等待开始，可继续输入')}
            </small>
          )}
          {control ? (
            <ControlButton
              htmlType="button"
              disabled={controlling}
              onClick={async () => {
                setControlling(true);
                setControlError('');
                try {
                  await control();
                } catch {
                  setControlError(interfaceCopy('操作未完成，请重试。'));
                } finally {
                  setControlling(false);
                }
              }}
            >
              {paused ? interfaceCopy('继续处理') : interfaceCopy('停止并暂停队列')}
            </ControlButton>
          ) : null}
        </h3>
      )}
      {controlError ? (
        <StatusNotice as="p" tone="error" className="sess-dock-error" role="alert">
          {controlError}
        </StatusNotice>
      ) : null}
      <ol>
        {queued.map((input, index) => (
          <QueueRow
            key={input.id}
            input={input}
            position={index + 1}
            onWithdraw={onWithdraw}
            onEdit={onEdit}
            readOnly={readOnly}
            canWithdraw={!readOnly || input.remoteWithdrawAllowed === true}
          />
        ))}
      </ol>
      {rejected.length > 0 && (
        <>
          <h3>
            {interfaceCopy('未发送')} · {rejected.length}
          </h3>
          <ol className="sess-queue-list">
            {rejected.map((input) => (
              <li key={input.id} className="sess-queue-row">
                <div className="sess-queue-body">
                  <span className="sess-queue-text">{input.text}</span>
                  <StatusNotice as="small" tone="info" role="status">
                    {input.blockedReason?.startsWith('delivery_attempt_')
                      ? interfaceCopy('多次投递未完成，请重试。')
                      : (input.blockedReason ?? interfaceCopy('消息未被接收。'))}
                  </StatusNotice>
                </div>
                {onRetry && (
                  <ControlButton htmlType="button" onClick={() => onRetry(input)}>
                    {interfaceCopy('编辑后重试')}
                  </ControlButton>
                )}
              </li>
            ))}
          </ol>
        </>
      )}
    </section>
  );
}
