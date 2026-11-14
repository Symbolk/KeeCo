import type { ReactNode } from 'react';
import { UserMessageBubble } from '@keeco/components/advanced/conversation/dsh/UserMessageBubble';
import '@keeco/components/advanced/conversation/dsh/host.css';
import { interfaceCopy, useInterfaceLanguage } from '@keeco/shared/interfaceCopy';

export function SessionUserBubble({ children }: { children: ReactNode }) {
  return <UserMessageBubble className="sess-dsh sess-message-bubble">{children}</UserMessageBubble>;
}

export function PendingFirstMessage({ text }: { text: string }) {
  useInterfaceLanguage();
  return (
    <div className="sess-column">
      <div className="sess-message" data-role="user">
        <SessionUserBubble>{text}</SessionUserBubble>
      </div>
      <p className="sess-live" role="status">
        <span className="sess-live-dot" aria-hidden />
        {interfaceCopy('发送中')}
      </p>
    </div>
  );
}
