/** Source port of DSH TurnProcessNodeView. The host supplies persisted turn
 * settlement and elapsed time; successful turns alone can fold their process. */
import { ChevronRight } from 'lucide-react';
import css from './ChatTurnProcess.module.css';
export function ChatTurnProcess({
  turnKey,
  label,
  open,
  foldable,
  onToggle
}: {
  turnKey: string;
  label: string;
  open: boolean;
  foldable: boolean;
  onToggle: () => void;
}) {
  return (
    <button
      type="button"
      className={`sess-dsh ${css.root}`}
      data-turn-process={turnKey}
      data-open={open || undefined}
      disabled={!foldable}
      aria-expanded={foldable ? open : undefined}
      onClick={(event) => {
        event.currentTarget.focus();
        onToggle();
      }}
    >
      <span className={css.label}>{label}</span>
      {foldable && <ChevronRight className={css.chevron} aria-hidden />}
    </button>
  );
}
