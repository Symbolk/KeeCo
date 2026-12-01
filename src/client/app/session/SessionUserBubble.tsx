import type { ReactNode } from 'react';
import { UserMessageBubble } from '@keeco/components/advanced/conversation/dsh/UserMessageBubble';
import '@keeco/components/advanced/conversation/dsh/host.css';
import { interfaceCopy, useInterfaceLanguage } from '@keeco/shared/interfaceCopy';

export function SessionUserBubble({ children }: { children: ReactNode }) {
  return <UserMessageBubble className="sess-dsh sess-message-bubble">{children}</UserMessageBubble>;
}

// DSH MessageItem places the content stack and the action strip on separate rows.
export function SessionUserMessage({
  children,
  actions,
  itemId,
  fromPeer
}: {
  children: ReactNode;
  actions?: ReactNode;
  itemId?: string | undefined;
  fromPeer?: boolean;
}) {
  return (
    <div
      className="sess-message sess-dsh"
      data-role="user"
      data-peer={fromPeer || undefined}
      data-item-id={itemId}
    >
      <div className="sess-user-stack">{children}</div>
      {actions}
    </div>
  );
}

export function PendingFirstMessage({
  text,
  accepted = false
}: {
  text: string;
  accepted?: boolean;
}) {
  useInterfaceLanguage();
  return (
    <div className="sess-scroll">
      <div className="sess-column">
        <SessionUserMessage>
          <SessionUserBubble>{text}</SessionUserBubble>
        </SessionUserMessage>
        <div className="sess-live" aria-busy="true">
          <span className="sess-live-dot" aria-hidden />
          <span className="sess-live-label" role="status">
            {interfaceCopy(accepted ? '准备开始任务' : '正在创建会话')}
          </span>
        </div>
      </div>
    </div>
  );
}
