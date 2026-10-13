import { Button as ControlButton } from '@keeco/components/basic/Controls';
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
    <section id="session-highlights" className="sess-hl-card" aria-label="会话收藏夹">
      <header>
        <h2>收藏夹</h2>
        <ControlButton className="sess-icon-button" aria-label="收起收藏夹" onClick={onClose}>
          <X size={16} />
        </ControlButton>
      </header>
      <HighlightsList
        key={sessionId}
        scope={{ kind: 'session', id: sessionId }}
        onOpenSource={onOpenSource}
      />
    </section>
  );
}
