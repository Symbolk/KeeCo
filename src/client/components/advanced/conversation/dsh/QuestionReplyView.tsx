/** Source-adapted DSH QuestionReplyBubble; host supplies durable answer facts. */
import { IconCheckOutlineRegular, IconCopyOutlineRegular, Tooltip } from './primitives';
import { UserMessageBubble } from './UserMessageBubble';
import { useClipboardCopy } from './use-clipboard-copy';
import { replyAnswerValues, replyClipboardText, type QuestionReplyData } from './reply-data';
import css from './QuestionReplyView.module.css';
export function QuestionReplyBubble({
  data,
  t
}: {
  data: QuestionReplyData;
  t: (key: string) => string;
}) {
  const copyText = replyClipboardText(data, t);
  const { copied, onCopy } = useClipboardCopy(copyText);
  return (
    <div
      className={css.row}
      data-question-reply={data.callId}
      data-reply-outcome={data.outcome}
      role="group"
      aria-label={t('reply.label')}
    >
      <div className={css.bubbleWidth}>
        <UserMessageBubble className={css.bubble}>
          {data.questions.length === 0 ? (
            <p className={css.text}>{data.text}</p>
          ) : (
            <dl className={css.details}>
              {data.questions.map((question) => {
                const values = replyAnswerValues(data, question.id);
                return (
                  <div key={question.id}>
                    <dt className={css.question}>
                      {question.header && question.header !== question.question && (
                        <span className={css.header}>{question.header}</span>
                      )}
                      <span>{question.question}</span>
                    </dt>
                    <dd className={css.answer}>
                      {values.length === 0 ? t('reply.skipped') : values.join(', ')}
                    </dd>
                  </div>
                );
              })}
            </dl>
          )}
        </UserMessageBubble>
      </div>
      <div className={css.actions}>
        {data.time !== undefined && (
          <span className={css.time}>
            {new Intl.DateTimeFormat(undefined, {
              hour: '2-digit',
              minute: '2-digit',
              hour12: false
            }).format(data.time)}
          </span>
        )}
        <Tooltip label={copied ? t('copied') : t('copy')} side="bottom">
          <button
            type="button"
            className={css.action}
            aria-label={copied ? t('copied') : t('copy')}
            onClick={onCopy}
          >
            {copied ? <IconCheckOutlineRegular /> : <IconCopyOutlineRegular />}
          </button>
        </Tooltip>
      </div>
    </div>
  );
}
