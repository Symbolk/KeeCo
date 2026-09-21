import { ArrowUpRight } from 'lucide-react';
import './SuggestionChips.css';

export function SuggestionChips({
  suggestions,
  disabled,
  onSelect
}: {
  suggestions: string[];
  disabled?: boolean;
  onSelect?: (suggestion: string) => void;
}) {
  if (!suggestions.length) return null;
  return (
    <div className="agent-suggestion-chips" role="group" aria-label="下一步建议">
      {suggestions.map((suggestion) => (
        <button
          type="button"
          className="agent-suggestion-chip"
          key={suggestion}
          disabled={disabled || !onSelect}
          onClick={() => onSelect?.(suggestion)}
        >
          <span>{suggestion}</span>
          <ArrowUpRight size={13} aria-hidden />
        </button>
      ))}
    </div>
  );
}
