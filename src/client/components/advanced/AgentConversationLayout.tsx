import type { ReactNode } from 'react';
import './AgentConversationLayout.css';

/** One scroll owner for conversation content, with a bottom composer on every viewport. */
export function AgentConversationLayout({
  children,
  composer,
  label
}: {
  children: ReactNode;
  composer: ReactNode;
  label?: string;
}) {
  return (
    <section className="agent-conversation-layout" aria-label={label}>
      <div className="agent-conversation-layout__content">{children}</div>
      <footer className="agent-conversation-layout__composer">{composer}</footer>
    </section>
  );
}
