import { Button as ControlButton } from '@keeco/components/basic/Controls';
import { TextInput } from '@keeco/components/basic/TextFields';
/**
 * 统一 Session — InteractionDock: everything waiting on the user, attached to
 * the top of the composer as one panel (US10/US11; UX §4). Tool approvals and
 * open questions are pages of the same panel — deciding one never blocks the
 * others, and the next one takes its place. Answers carry the durable
 * questionId through the DC03 answer route and decisions carry the payload's
 * own run/call/digest facts, so the timeline's SSE tail — not a local echo —
 * shows the result.
 */

import type { JSX } from 'react';

import { useEffect, useRef, useState } from 'react';
import { ChevronLeft, ChevronRight, MessageCircleQuestion } from 'lucide-react';
import type { SessionItemView } from '../session/types';
import { approvalModeLabels, type ApprovalRequest } from './approvalPresentation';
import { toolIcon } from '../session/zcode/ToolSummaryRow';

interface InteractionDockProps {
  questions: SessionItemView[];
  approvals: ApprovalRequest[];
  onAnswer: (answers: { item: SessionItemView; answer: string }[]) => void | Promise<void>;
  onDecideApproval: (
    request: ApprovalRequest,
    decision: 'approved' | 'rejected'
  ) => void | Promise<void>;
}

type DockEntry =
  | { kind: 'approval'; key: string; request: ApprovalRequest }
  | { kind: 'question'; key: string; item: SessionItemView };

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
        [key]:
          error instanceof Error
            ? error.message === 'stale'
              ? '这项确认已失效，任务可能已经结束。请刷新会话后继续。'
              : error.message === 'conflict'
                ? '这项确认的状态已变更，请刷新后查看最新结果。'
                : error.message
            : fallback
      }));
    } finally {
      inFlight.current.delete(key);
      setPending((current) => ({ ...current, [key]: false }));
    }
  };
  return { pending, errors, run };
}

function Pager({
  index,
  total,
  onMove
}: {
  index: number;
  total: number;
  onMove: (delta: -1 | 1) => void;
}): JSX.Element | null {
  if (total < 2) return null;
  return (
    <nav className="sess-dock-pager" aria-label="切换待处理事项">
      <ControlButton
        htmlType="button"
        aria-label="上一项"
        disabled={index === 0}
        onClick={() => onMove(-1)}
      >
        <ChevronLeft size={15} aria-hidden />
      </ControlButton>
      <span aria-live="polite">
        {index + 1} / {total}
      </span>
      <ControlButton
        htmlType="button"
        aria-label="下一项"
        disabled={index === total - 1}
        onClick={() => onMove(1)}
      >
        <ChevronRight size={15} aria-hidden />
      </ControlButton>
    </nav>
  );
}

function ApprovalPage({
  request,
  pager,
  busy,
  error,
  onDecide
}: {
  request: ApprovalRequest;
  pager: JSX.Element | null;
  busy: boolean;
  error?: string;
  onDecide: (decision: 'approved' | 'rejected') => void;
}): JSX.Element {
  const Icon = toolIcon(request.category);
  return (
    <article
      className="sess-dock-page"
      data-kind="approval"
      aria-label={`需要确认：${request.action}`}
    >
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
        {pager}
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
        <ControlButton
          htmlType="button"
          className="sess-dock-button"
          disabled={busy}
          onClick={() => onDecide('rejected')}
        >
          拒绝
        </ControlButton>
        <ControlButton
          htmlType="button"
          className="sess-dock-button"
          data-variant="primary"
          disabled={busy}
          onClick={() => onDecide('approved')}
        >
          批准
        </ControlButton>
      </footer>
    </article>
  );
}

function QuestionPage({
  question,
  pager,
  busy,
  error,
  draft,
  onDraftChange,
  onRespond,
  canSubmit,
  total
}: {
  question: SessionItemView;
  pager: JSX.Element | null;
  busy: boolean;
  error?: string;
  draft: string;
  onDraftChange: (draft: string) => void;
  onRespond: () => void;
  canSubmit: boolean;
  total: number;
}): JSX.Element {
  const payload = (
    question.payload && typeof question.payload === 'object' ? question.payload : {}
  ) as { question?: string; reason?: string; options?: string[] | null };
  const options = payload.options ?? [];
  return (
    <article className="sess-dock-page" data-kind="question" aria-label="待回应问题">
      <header className="sess-dock-head">
        <span className="sess-dock-icon" aria-hidden>
          <MessageCircleQuestion size={15} />
        </span>
        <div className="sess-dock-title">
          <span className="sess-dock-kicker">需要你的补充</span>
          <strong>{payload.question ?? '需要你的补充'}</strong>
        </div>
        {pager}
      </header>
      {payload.reason ? <p className="sess-dock-reason">{payload.reason}</p> : null}
      {options.length ? (
        <div className="sess-dock-options" role="group" aria-label="可选回答">
          {options.map((option, index) => (
            <ControlButton
              key={option}
              htmlType="button"
              className="sess-dock-option"
              disabled={busy}
              aria-pressed={draft === option}
              onClick={() => onDraftChange(option)}
            >
              <span className="sess-dock-option-index" aria-hidden>
                {index + 1}
              </span>
              {option}
            </ControlButton>
          ))}
        </div>
      ) : null}
      <div className="sess-dock-reply">
        <TextInput
          type="text"
          aria-label={options.length ? '其他回答' : '回答'}
          placeholder={options.length ? '其他，请输入…' : '输入回答'}
          value={draft}
          disabled={busy}
          onChange={(event) => onDraftChange(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'Enter' && !event.nativeEvent.isComposing && canSubmit && total === 1)
              onRespond();
          }}
        />
        <ControlButton
          htmlType="button"
          className="sess-dock-button"
          data-variant="primary"
          disabled={busy || !canSubmit}
          onClick={onRespond}
        >
          {total > 1 ? '提交全部回答' : '回答'}
        </ControlButton>
      </div>
      {error ? (
        <p className="sess-dock-error" role="alert">
          {error}
        </p>
      ) : null}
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
  const entries: DockEntry[] = [
    ...approvals.map((request) => ({ kind: 'approval' as const, key: request.itemId, request })),
    ...questions.map((item) => ({ kind: 'question' as const, key: item.itemId, item }))
  ];
  const [focusKey, setFocusKey] = useState<string>();
  // Typed answers survive paging to another item and back.
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [direction, setDirection] = useState<'next' | 'prev'>('next');
  // A resolved entry leaves; keep the reader on the entry that took its place.
  const lastIndex = useRef(0);
  const found = entries.findIndex((entry) => entry.key === focusKey);
  const index = found >= 0 ? found : Math.min(lastIndex.current, Math.max(0, entries.length - 1));
  useEffect(() => {
    lastIndex.current = index;
  }, [index]);
  if (!entries.length) return null;
  const current = entries[index]!;
  const move = (delta: -1 | 1) => {
    const next = entries[index + delta];
    if (!next) return;
    setDirection(delta > 0 ? 'next' : 'prev');
    setFocusKey(next.key);
  };
  const questionGroup =
    current.kind === 'question'
      ? questions.filter((item) => {
          const payload = item.payload as { askedByRun?: string; sourceInputSeq?: number } | null;
          const active = current.item.payload as {
            askedByRun?: string;
            sourceInputSeq?: number;
          } | null;
          return (
            item.itemId === current.item.itemId ||
            (!!active?.askedByRun &&
              payload?.askedByRun === active.askedByRun &&
              payload?.sourceInputSeq === active.sourceInputSeq)
          );
        })
      : [];
  const groupKey = questionGroup
    .map((item) => item.itemId)
    .sort()
    .join('|');
  const canSubmit = questionGroup.every((item) => !!drafts[item.itemId]?.trim());
  const pager = <Pager index={index} total={entries.length} onMove={move} />;
  return (
    <section className="sess-dock" aria-label="待你处理" data-direction={direction}>
      {current.kind === 'approval' ? (
        <ApprovalPage
          key={current.key}
          request={current.request}
          pager={pager}
          busy={!!pending[current.key]}
          error={errors[current.key]}
          onDecide={(decision) =>
            void run(
              current.key,
              () => onDecideApproval(current.request, decision),
              '确认未送达，请重试。'
            )
          }
        />
      ) : (
        <QuestionPage
          key={current.key}
          question={current.item}
          pager={pager}
          busy={!!pending[groupKey]}
          error={errors[groupKey]}
          total={questionGroup.length}
          canSubmit={canSubmit}
          draft={drafts[current.key] ?? ''}
          onDraftChange={(draft) => setDrafts((prior) => ({ ...prior, [current.key]: draft }))}
          onRespond={() =>
            void run(
              groupKey,
              () =>
                onAnswer(
                  questionGroup.map((item) => ({ item, answer: drafts[item.itemId]!.trim() }))
                ),
              '回应未发送，请重试。'
            )
          }
        />
      )}
    </section>
  );
}
