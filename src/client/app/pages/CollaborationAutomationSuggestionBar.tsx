import { Check, Clock3, LoaderCircle, X } from 'lucide-react';
import './CollaborationAutomationSuggestionBar.css';

export function CollaborationAutomationSuggestionBar({
  collaborationTitle,
  candidates,
  selectedIndex,
  confirmPending,
  confirmDisabled,
  onSelect,
  onConfirm,
  onDismiss
}: {
  collaborationTitle: string;
  candidates: string[];
  selectedIndex: number;
  confirmPending: boolean;
  confirmDisabled: boolean;
  onSelect: (index: number) => void;
  onConfirm: () => void;
  onDismiss: () => void;
}) {
  return (
    <section className="collaboration-automation-suggestion" aria-label="定时任务建议">
      <header>
        <span aria-hidden>
          <Clock3 size={16} />
        </span>
        <div>
          <strong>本轮结果中有可安排的任务</strong>
          {collaborationTitle ? <small>{collaborationTitle}</small> : null}
        </div>
        <button type="button" aria-label="关闭定时任务建议" onClick={onDismiss}>
          <X size={15} aria-hidden />
        </button>
      </header>
      <div role="radiogroup" aria-label="选择待创建的自动化任务">
        {candidates.map((candidate, index) => (
          <button
            key={candidate}
            type="button"
            role="radio"
            aria-checked={selectedIndex === index}
            className={selectedIndex === index ? 'is-selected' : undefined}
            onClick={() => onSelect(index)}
          >
            <span aria-hidden>{selectedIndex === index ? <Check size={13} /> : null}</span>
            <b>{candidate}</b>
          </button>
        ))}
      </div>
      <footer>
        <p>核对任务内容与执行时间，确认后即可创建。</p>
        <div>
          <button type="button" onClick={onDismiss}>
            暂不创建
          </button>
          <button
            type="button"
            className="is-confirm"
            disabled={confirmDisabled}
            onClick={onConfirm}
          >
            {confirmPending ? (
              <LoaderCircle className="agent-home-spin" size={14} aria-hidden />
            ) : null}
            核对并创建
          </button>
        </div>
      </footer>
    </section>
  );
}
