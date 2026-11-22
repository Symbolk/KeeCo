import { StatusNotice } from '@keeco/components/basic/StatusNotice';
import { interfaceCopy } from '@keeco/shared/interfaceCopy';
import { isSkippedQuestionAnswer } from '../../genui/questionAnswer';
import { QuestionReplyBubble } from '@keeco/components/advanced/conversation/dsh/QuestionReplyView';
import '@keeco/components/advanced/conversation/dsh/host.css';

export function HostQuestionReply({
  itemId,
  question,
  answer,
  answered
}: {
  itemId: string;
  question: string;
  answer?: string;
  answered: boolean;
}) {
  if (!answered)
    return (
      <StatusNotice as="p" tone="info" className="sess-notice">
        {question} · {interfaceCopy('已停止等待')}
      </StatusNotice>
    );
  return (
    <div className="sess-dsh">
      <QuestionReplyBubble
        data={{
          callId: itemId,
          outcome: 'answered',
          questions: [{ id: itemId, question }],
          answers: [
            { id: itemId, selected: answer && !isSkippedQuestionAnswer(answer) ? [answer] : [] }
          ],
          text: answer ?? ''
        }}
        t={(key) =>
          ({
            'reply.label': interfaceCopy('问题与回答'),
            'reply.skipped': interfaceCopy('已跳过'),
            'reply.answerLabel': interfaceCopy('回答：'),
            copy: interfaceCopy('复制'),
            copied: interfaceCopy('已复制')
          })[key] ?? key
        }
      />
    </div>
  );
}
