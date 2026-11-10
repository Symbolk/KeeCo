import { MessageSquare } from 'lucide-react';
import { useEffect, useId, useState, type JSX } from 'react';
import { readAgentAttachmentBlob } from '../../shared/api/agentAttachments';
import { interfaceCopy, useInterfaceLanguage } from '@keeco/shared/interfaceCopy';
import { Button as ControlButton } from '@keeco/components/basic/Controls';
import { MultilineInput } from '@keeco/components/basic/TextFields';
import { Radio, ChoiceInput } from '@keeco/components/basic';
import type { SessionItemView } from '../session/types';
import { AskQuestionText } from './AskQuestionText';
import { isSkippedQuestionAnswer } from './questionAnswer';
import './InteractionCards.css';

type QuestionChoice = string | { label?: string; imageAttachmentId?: string };

function choiceLabel(option: QuestionChoice): string {
  return typeof option === 'string' ? option : (option.label ?? '');
}

function QuestionOptionPreview({ attachmentId }: { attachmentId: string }): JSX.Element {
  const [url, setUrl] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    const controller = new AbortController();
    let objectUrl: string | undefined;
    readAgentAttachmentBlob(attachmentId, controller.signal, 2_000_000)
      .then((blob) => {
        if (!blob.type.startsWith('image/')) {
          setFailed(true);
          return;
        }
        objectUrl = URL.createObjectURL(blob);
        setUrl(objectUrl);
      })
      .catch(() => {
        if (!controller.signal.aborted) setFailed(true);
      });
    return () => {
      controller.abort();
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [attachmentId]);
  if (failed)
    return <span className="sess-dock-option-missing">{interfaceCopy('预览不可用')}</span>;
  if (!url)
    return <span className="sess-dock-option-missing">{interfaceCopy('正在加载预览')}</span>;
  return <img className="sess-dock-option-preview" src={url} alt="" />;
}

export default function AskQuestion({
  question,
  pager,
  busy,
  error,
  draft,
  onDraftChange,
  onRespond,
  onSkip,
  canSubmit,
  total,
  completed,
  onNextUnanswered,
  submitted
}: {
  question: SessionItemView;
  pager: JSX.Element | null;
  busy: boolean;
  error?: string;
  draft: string;
  onDraftChange: (draft: string) => void;
  onRespond: () => void;
  onSkip: () => void;
  canSubmit: boolean;
  total: number;
  completed: number;
  onNextUnanswered: () => void;
  submitted: boolean;
}): JSX.Element {
  useInterfaceLanguage();
  const answerId = useId();
  const payload = (
    question.payload && typeof question.payload === 'object' ? question.payload : {}
  ) as {
    question?: string;
    reason?: string;
    options?: QuestionChoice[] | null;
    responseMode?: 'continue' | 'respond';
  };
  const options = (payload.options ?? []).filter((option) => choiceLabel(option) !== '');
  const labels = options.map(choiceLabel);
  const [other, setOther] = useState(false);
  const customAnswer = !labels.includes(draft) ? draft : '';
  return (
    <article
      className="sess-dock-page"
      data-kind="question"
      aria-label={interfaceCopy('待回应问题')}
      aria-busy={busy}
    >
      <div className="sess-dock-question-body">
        <header className="sess-dock-head">
          <MessageSquare size={16} aria-hidden />
          <strong>{interfaceCopy('需要你的答复')}</strong>
          <span className="sess-decision-status">
            {submitted
              ? interfaceCopy('已提交')
              : total > 1
                ? interfaceCopy('已完成 {{v0}}/{{v1}}', { v0: completed, v1: total })
                : interfaceCopy('待回答')}
          </span>
          {pager}
        </header>
        <AskQuestionText>{payload.question ?? interfaceCopy('需要你的补充')}</AskQuestionText>
        {payload.reason ? <p className="sess-dock-reason">{payload.reason}</p> : null}
        {options.length ? (
          <Radio.Group
            className="sess-dock-options"
            aria-label={interfaceCopy('可选回答')}
            value={other || customAnswer ? undefined : draft ? labels.indexOf(draft) : undefined}
            disabled={busy || submitted}
            onChange={(event) => {
              const value = event.target.value as number;
              setOther(false);
              onDraftChange(labels[value]!);
            }}
          >
            {options.map((option, index) => (
              <ChoiceInput
                type="radio"
                presentation="compact"
                marker={String.fromCharCode(65 + index)}
                key={labels[index]}
                value={index}
                className="sess-dock-option"
                data-selected={draft === labels[index] && !other}
              >
                {typeof option !== 'string' && option.imageAttachmentId ? (
                  <QuestionOptionPreview attachmentId={option.imageAttachmentId} />
                ) : null}
                {labels[index]}
              </ChoiceInput>
            ))}
          </Radio.Group>
        ) : null}
      </div>
      <div className="sess-dock-reply" data-choice={options.length > 0 || undefined}>
        {options.length ? (
          <span className="keeco-choice-marker" aria-hidden>
            {String.fromCharCode(65 + options.length)}
          </span>
        ) : null}
        <MultilineInput
          id={answerId}
          aria-label={options.length ? interfaceCopy('其他') : interfaceCopy('回答')}
          placeholder={options.length ? interfaceCopy('其他') : interfaceCopy('输入回答')}
          value={options.length && !other ? customAnswer : draft}
          disabled={busy || submitted}
          autoSize={{ minRows: options.length ? 1 : 3, maxRows: 3 }}
          className="sess-dock-answer-input"
          onChange={(event) => {
            setOther(true);
            onDraftChange(event.target.value);
          }}
          onKeyDown={(event) => {
            if (
              event.key === 'Enter' &&
              !event.nativeEvent.isComposing &&
              (event.ctrlKey || event.metaKey) &&
              canSubmit &&
              total === 1
            ) {
              event.preventDefault();
              onRespond();
            }
          }}
        />
      </div>
      <footer className="sess-dock-question-footer">
        {error ? (
          <p className="sess-dock-error" role="alert">
            {error}
          </p>
        ) : null}
        {!busy && !submitted && total === 1 && (
          <span className="sess-dock-hint">{interfaceCopy('⌘ / Ctrl + Enter 回答')}</span>
        )}
        {submitted || busy ? (
          <span className="sess-dock-hint" role="status">
            {submitted ? interfaceCopy('已提交，正在继续…') : interfaceCopy('正在提交…')}
          </span>
        ) : null}
        {total > 1 && !canSubmit ? (
          <ControlButton
            htmlType="button"
            color="primary"
            disabled={busy || submitted}
            onClick={onNextUnanswered}
          >
            {interfaceCopy('填写下一项')}
          </ControlButton>
        ) : null}
        <ControlButton htmlType="button" disabled={busy || submitted} onClick={onSkip}>
          {interfaceCopy('跳过')}
        </ControlButton>
        <ControlButton
          htmlType="button"
          className="sess-dock-button"
          type="primary"
          disabled={busy || submitted || !canSubmit}
          onClick={onRespond}
        >
          {total > 1 ? interfaceCopy('提交全部回答') : interfaceCopy('回答')}
        </ControlButton>
      </footer>
    </article>
  );
}

export function AskQuestionResult({
  question,
  answer,
  submittedBy,
  answered
}: {
  question: string;
  answer?: string;
  submittedBy?: string | undefined;
  answered: boolean;
}) {
  useInterfaceLanguage();
  return (
    <section
      className="sess-interaction-result sess-question-receipt"
      data-status={answered ? 'completed' : 'waiting'}
      aria-label={interfaceCopy(answered ? '已回应' : '等待回应')}
    >
      <AskQuestionText className="sess-interaction-result-title sess-question-receipt-title">
        {question}
      </AskQuestionText>
      <p className="sess-interaction-result-answer sess-question-receipt-answer">
        {answered
          ? answer && isSkippedQuestionAnswer(answer)
            ? interfaceCopy('已跳过')
            : answer
          : interfaceCopy('已停止等待')}
      </p>
      {answered && submittedBy && (
        <small>{interfaceCopy('提交人：{{v0}}', { v0: submittedBy })}</small>
      )}
    </section>
  );
}
