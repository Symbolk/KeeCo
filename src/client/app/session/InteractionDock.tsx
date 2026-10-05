/**
 * 统一 Session — InteractionDock: everything waiting on the user, as cards
 * docked above the composer (US10/US11; UX §4). Tool approvals and open
 * questions wait independently — deciding one never blocks the others.
 * Answers carry the durable questionId through the DC03 answer route and
 * decisions carry the payload's own run/call/digest facts, so the timeline's
 * SSE tail — not a local echo — shows the result.
 */

import type { JSX } from 'react';

import { useRef, useState } from 'react';
import { MessageCircleQuestion } from 'lucide-react';
import type { SessionItemView } from './types';
import { approvalModeLabels, type ApprovalRequest } from './approvalPresentation';
import { toolIcon } from './zcode/ToolSummaryRow';

interface InteractionDockProps {
  questions: SessionItemView[];
  approvals: ApprovalRequest[];
  onAnswer: (item: SessionItemView, answer: string) => void | Promise<void>;
  onDecideApproval: (
    request: ApprovalRequest,
    decision: 'approved' | 'rejected'
  ) => void | Promise<void>;
}

function useOnce() {
  const inFlight = useRef(new Set<string>());
  const [pending, setPending] = useState<Record<string, boolean>>({});
  const [errors, setErrors] = useState<Record<string, string>>({});
  const run = async (key: string, action: () => void | Promise<void>, fallback: string) => {
    if (inFlight.current.has(key)) return;
    inFlight.current.add(key);
    setPending((current) => ({ ...current, [key]: true }));
    setErrors((current) => ({ ...current, [key]: '' }));
    try {
      await action();
    } catch (error) {
      setErrors((current) => ({
        ...current,
        [key]: error instanceof Error ? error.message : fallback
      }));
    } finally {
      inFlight.current.delete(key);
      setPending((current) => ({ ...current, [key]: false }));
    }
  };
  return { pending, errors, run };
}

function ApprovalCard({
  request,
  busy,
  error,
  onDecide
}: {
  request: ApprovalRequest;
  busy: boolean;
  error?: string;
  onDecide: (decision: 'approved' | 'rejected') => void;
}): JSX.Element {
  const Icon = toolIcon(request.category);
  return (
    <article className="sess-dock-card" data-kind="approval" aria-label={`需要确认：${request.action}`}>
      <header className="sess-dock-head">
        <span className="sess-dock-icon" aria-hidden>
          <Icon size={15} />
        </span>
        <div className="sess-dock-title">
          <span className="sess-dock-kicker">
            需要你的确认
            {request.mode ? (
              <span className="sess-dock-mode">{approvalModeLabels[request.mode]}</span>
            ) : null}
          </span>
          <strong>
            {request.action}
            {request.target ? <span className="sess-dock-target"> · {request.target}</span> : null}
          </strong>
        </div>
      </header>
      <p className="sess-dock-reason">{request.reason}</p>
      {request.changes.length ? (
        <ul className="sess-dock-changes" aria-label="将要进行的修改">
          {request.changes.map((change, index) => (
            <li key={index}>{change}</li>
          ))}
          {request.more ? <li className="sess-dock-more">另有 {request.more} 处修改</li> : null}
        </ul>
      ) : null}
      {error ? (
        <p className="sess-dock-error" role="alert">
          {error}
        </p>
      ) : null}
      <footer className="sess-dock-actions">
        <button
          type="button"
          className="sess-dock-button"
          disabled={busy}
          onClick={() => onDecide('rejected')}
        >
          拒绝
        </button>
        <button
          type="button"
          className="sess-dock-button"
          data-variant="primary"
          disabled={busy}
          onClick={() => onDecide('approved')}
        >
          批准
        </button>
      </footer>
    </article>
  );
}

function QuestionCard({
  question,
  busy,
  error,
  onRespond
}: {
  question: SessionItemView;
  busy: boolean;
  error?: string;
  onRespond: (answer: string) => void;
}): JSX.Element {
  const [draft, setDraft] = useState('');
  const payload = (
    question.payload && typeof question.payload === 'object' ? question.payload : {}
  ) as { question?: string; reason?: string; options?: string[] | null };
  const text = draft.trim();
  return (
    <article className="sess-dock-card" data-kind="question" aria-label="待回应问题">
      <header className="sess-dock-head">
        <span className="sess-dock-icon" aria-hidden>
          <MessageCircleQuestion size={15} />
        </span>
        <div className="sess-dock-title">
          <span className="sess-dock-kicker">需要你的补充</span>
          <strong>{payload.question ?? '需要你的补充'}</strong>
        </div>
      </header>
      {payload.reason ? <p className="sess-dock-reason">{payload.reason}</p> : null}
      {error ? (
        <p className="sess-dock-error" role="alert">
          {error}
        </p>
      ) : null}
      {payload.options?.length ? (
        <div className="sess-dock-options">
          {payload.options.map((option) => (
            <button
              key={option}
              type="button"
              className="sess-dock-option"
              disabled={busy}
              onClick={() => onRespond(option)}
            >
              {option}
            </button>
          ))}
        </div>
      ) : (
        <div className="sess-dock-reply">
          <input
            type="text"
            aria-label="回答"
            placeholder="输入回答"
            value={draft}
            onChange={(event) => setDraft(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Enter' && !event.nativeEvent.isComposing && text) onRespond(text);
            }}
          />
          <button
            type="button"
            className="sess-dock-button"
            data-variant="primary"
            disabled={busy || !text}
            onClick={() => onRespond(text)}
          >
            回答
          </button>
        </div>
      )}
    </article>
  );
}

export default function InteractionDock({
  questions,
  approvals,
  onAnswer,
  onDecideApproval
}: InteractionDockProps): JSX.Element | null {
  const { pending, errors, run } = useOnce();
  if (!questions.length && !approvals.length) return null;
  return (
    <section className="sess-dock" aria-label="待你处理">
      {approvals.map((request) => (
        <ApprovalCard
          key={request.itemId}
          request={request}
          busy={!!pending[request.itemId]}
          error={errors[request.itemId]}
          onDecide={(decision) =>
            void run(
              request.itemId,
              () => onDecideApproval(request, decision),
              '确认未送达，请重试。'
            )
          }
        />
      ))}
      {questions.map((question) => (
        <QuestionCard
          key={question.itemId}
          question={question}
          busy={!!pending[question.itemId]}
          error={errors[question.itemId]}
          onRespond={(answer) =>
            void run(question.itemId, () => onAnswer(question, answer), '回应未发送，请重试。')
          }
        />
      ))}
    </section>
  );
}
