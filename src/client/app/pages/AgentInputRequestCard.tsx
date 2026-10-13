import { ChoiceInput } from '@keeco/components/basic/SpecialFields';
import { Button as ControlButton } from '@keeco/components/basic/Controls';
import { TextInput, MultilineInput } from '@keeco/components/basic/TextFields';
import { useId, useState } from 'react';
import { Check, ChevronRight, LoaderCircle } from 'lucide-react';
import type { CollaborationRunInputRequestView } from '@keeco/shared/api';
import { AgentMessageContent, messageContainsAskHumanHelp } from '@keeco/shared/agent';
import './AgentInputRequestCard.css';

export function AgentInputRequestCard({
  request,
  value,
  pending,
  error,
  step,
  total,
  onChange,
  onSubmit,
  onSubmitAnswer,
  onSubmitResult
}: {
  request: CollaborationRunInputRequestView;
  value: string;
  pending: boolean;
  error?: string;
  step?: number;
  total?: number;
  onChange: (value: string) => void;
  onSubmit: () => void;
  onSubmitAnswer?: (answer: string) => void;
  onSubmitResult?: (answer: string, result: import('@keeco/shared/api').HumanInputResult) => void;
}) {
  const optionGroupId = useId();
  const [lastNote, setLastNote] = useState('');
  const multiple = request.selectionMode === 'multiple';
  const selected = multiple
    ? new Set(
        value
          .split('、')
          .map((item) => item.trim())
          .filter(Boolean)
      )
    : new Set(value ? [value] : []);
  const lastOption = request.options[request.options.length - 1];
  const lastSelected = Boolean(lastOption && selected.has(lastOption));
  const showProgress = Boolean(step && total && total > 1);
  const structuredHumanHelp = messageContainsAskHumanHelp(request.prompt);

  function toggleOption(option: string) {
    if (!multiple) {
      onChange(option);
      return;
    }
    const next = new Set(selected);
    if (next.has(option)) next.delete(option);
    else next.add(option);
    onChange(request.options.filter((item) => next.has(item)).join('、'));
  }

  function composeAnswer() {
    const note = lastNote.trim();
    if (!note) return value;
    if (lastOption && lastSelected && multiple) {
      return request.options
        .filter((item) => selected.has(item))
        .map((item) => (item === lastOption ? `${item}：${note}` : item))
        .join('、');
    }
    if (lastOption && lastSelected) return `${lastOption}：${note}`;
    return value ? `${value}；补充说明：${note}` : note;
  }

  function handleSubmit() {
    const answer = composeAnswer();
    if (onSubmitAnswer) onSubmitAnswer(answer);
    else onSubmit();
  }

  return (
    <section className="agent-input-request-card" aria-label="需要补充信息" aria-busy={pending}>
      {!structuredHumanHelp ? (
        <header>
          <h3>
            {request.prompt}
            {request.options.length ? <span>{multiple ? '多选' : '单选'}</span> : null}
          </h3>
        </header>
      ) : null}
      {showProgress ? (
        <div className="agent-input-request-progress" aria-label={`第 ${step} 步，共 ${total} 步`}>
          {Array.from({ length: total! }, (_, index) => (
            <span
              key={index}
              className={index + 1 < step! ? 'is-complete' : index + 1 === step ? 'is-current' : ''}
            >
              {index + 1 < step! ? <Check size={11} aria-hidden /> : null}
            </span>
          ))}
        </div>
      ) : null}
      {request.description ? (
        <p className="agent-input-request-description">{request.description}</p>
      ) : null}
      {structuredHumanHelp ? (
        <fieldset className="agent-input-request-structured-help" disabled={pending}>
          <AgentMessageContent
            content={request.prompt}
            keepHumanHelpUntilResolved
            onHumanHelpSubmit={(answer) => onSubmitAnswer?.(answer)}
            onHumanHelpResult={onSubmitResult}
          />
        </fieldset>
      ) : request.options.length ? (
        <div
          className="agent-input-request-options"
          role={multiple ? 'group' : 'radiogroup'}
          aria-label="可选回复"
        >
          {request.options.map((option) => {
            const isSelected = selected.has(option);
            return (
              <div className="agent-input-request-option-block" key={option}>
                <ChoiceInput
                  presentation="card"
                  className={isSelected ? 'is-selected' : undefined}
                  type={multiple ? 'checkbox' : 'radio'}
                  name={multiple ? undefined : optionGroupId}
                  checked={isSelected}
                  disabled={pending}
                  onChange={() => toggleOption(option)}
                >
                  <span>{option}</span>
                </ChoiceInput>
              </div>
            );
          })}
          <TextInput
            className="agent-input-request-option-note"
            aria-label="补充说明"
            value={lastNote}
            placeholder="可以补充对内容的指导备注（如可删减的内容、重点等）"
            disabled={pending}
            onChange={(event) => setLastNote(event.target.value)}
          />
        </div>
      ) : (
        <MultilineInput
          value={value}
          aria-label={`${request.agentName}收集的信息`}
          maxLength={8192}
          placeholder="输入你的补充信息…"
          disabled={pending}
          onChange={(event) => onChange(event.target.value)}
        />
      )}
      {error ? (
        <p className="agent-input-request-error" role="alert">
          {error}
        </p>
      ) : null}
      {structuredHumanHelp && pending ? (
        <p className="agent-input-request-description" role="status">
          <LoaderCircle className="agent-home-spin" size={14} aria-hidden /> 正在提交信息…
        </p>
      ) : null}
      {!structuredHumanHelp ? (
        <footer>
          <ControlButton
            className="agent-input-request-submit"
            color="primary"
            htmlType="button"
            disabled={pending || !value.trim()}
            onClick={handleSubmit}
          >
            {pending ? <LoaderCircle className="agent-home-spin" size={16} aria-hidden /> : null}
            {pending ? '正在提交…' : showProgress && step! < total! ? '下一步' : '确认继续'}
            <ChevronRight size={14} aria-hidden />
          </ControlButton>
        </footer>
      ) : null}
    </section>
  );
}
