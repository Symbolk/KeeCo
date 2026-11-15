import { ArrowRight } from 'lucide-react';
import type { ReactNode } from 'react';
import { Button } from './Controls';
import './PromptChoice.css';

/** A sample prompt can be read before installation, or opened as an editable draft. */
export function PromptChoice({
  children,
  label,
  onChoose
}: {
  children: ReactNode;
  label: string;
  onChoose?: () => void;
}) {
  if (!onChoose) return <div className="keeco-prompt-choice">{children}</div>;
  return (
    <Button
      className="keeco-prompt-choice"
      htmlType="button"
      variant="outlined"
      aria-label={label}
      onClick={onChoose}
    >
      {children}
      <span className="keeco-prompt-choice-arrow" aria-hidden>
        <ArrowRight size={17} />
      </span>
    </Button>
  );
}
