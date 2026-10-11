import { X } from 'lucide-react';
import type { HighlightView } from '@keeco/contracts';
import { HighlightsList } from './HighlightsList';
export function SessionHighlightsCard({
  sessionId,
  onClose,
  onOpenSource
}: {
  sessionId: string;
  onClose: () => void;
  onOpenSource: (view: HighlightView) => void;
}) {
  return (
    <section id="session-highlights" className="sess-hl-card" aria-label="会话拾萃">
      <header>
        <h2>拾萃</h2>
        <button className="sess-icon-button" aria-label="收起拾萃" onClick={onClose}>
          <X size={16} />
        </button>
      </header>
      <HighlightsList
        key={sessionId}
        scope={{ kind: 'session', id: sessionId }}
        onOpenSource={onOpenSource}
      />
    </section>
  );
}
