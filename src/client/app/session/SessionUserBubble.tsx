import type { ReactNode } from 'react';
import { interfaceCopy, useInterfaceLanguage } from '@keeco/shared/interfaceCopy';

export function SessionUserBubble({ children }: { children: ReactNode }) {
  return <div className="sess-message-bubble">{children}</div>;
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
