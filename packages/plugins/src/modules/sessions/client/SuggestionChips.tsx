import { interfaceCopy, useInterfaceLanguage } from '@keeco/shared/interfaceCopy';
import { Button as ControlButton } from '@keeco/components/basic/Controls';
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
  const interfaceLanguage = useInterfaceLanguage();
  void interfaceLanguage;
  if (!suggestions.length) return null;
  return (
    <div className="agent-suggestion-chips" role="group" aria-label={interfaceCopy('下一步建议')}>
      {suggestions.map((suggestion) => (
        <ControlButton
          htmlType="button"
          className="agent-suggestion-chip"
          key={suggestion}
          disabled={disabled || !onSelect}
          onClick={() => onSelect?.(suggestion)}
        >
          <span>{suggestion}</span>
          <ArrowUpRight size={13} aria-hidden />
        </ControlButton>
      ))}
    </div>
  );
}
