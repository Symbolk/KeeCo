import { ReviewContent } from '@keeco/components/basic/ReviewContent';
import { productMeasurements } from '@keeco/shared/telemetry/product';
import { useTranslation } from 'react-i18next';
import { interfaceCopy } from '@keeco/shared/interfaceCopy';
import { Button as ControlButton } from '@keeco/components/basic/Controls';
import {
  PersistentPermissionAction,
  approvalOptionsKey,
  type PermissionOptions
} from '../permissions/PersistentPermissionAction';
import { MultilineInput } from '@keeco/components/basic/TextFields';
import { Radio, ChoiceInput } from '@keeco/components/basic';
import './InteractionCards.css';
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

import { useEffect, useId, useRef, useState } from 'react';
import { Check, X, ChevronLeft, ChevronRight, MessageCircleQuestion } from 'lucide-react';
import type { SessionItemView } from '../session/types';
import { approvalModeLabels, type ApprovalRequest } from './approvalPresentation';
import { toolIcon } from '../session/tool-presentation/ToolSummaryRow';

interface InteractionDockProps {
  presentation?: 'attached' | 'inline';
  allowPersistentPermission?: boolean;
  questions: SessionItemView[];
  approvals: ApprovalRequest[];
  onAnswer: (answers: { item: SessionItemView; answer: string }[]) => void | Promise<void>;
  onDecideApproval: (
    request: ApprovalRequest,
    decision: 'approved' | 'rejected' | 'remember' | 'task',
    offerDigest?: string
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
              ? interfaceCopy('这项确认已失效，任务可能已经结束。请刷新会话后继续。')
              : error.message === 'conflict'
                ? interfaceCopy('这项确认的状态已变更，请刷新后查看最新结果。')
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
    <nav className="sess-dock-pager" aria-label={interfaceCopy('切换待处理事项')}>
      <ControlButton
        htmlType="button"
        aria-label={interfaceCopy('上一项')}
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
        aria-label={interfaceCopy('下一项')}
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
  onDecide,
  allowPersistentPermission
}: {
  allowPersistentPermission: boolean;
  request: ApprovalRequest;
  pager: JSX.Element | null;
  busy: boolean;
  error?: string;
  onDecide: (decision: 'approved' | 'rejected' | 'remember' | 'task', offerDigest?: string) => void;
}): JSX.Element {
  const Icon = toolIcon(request.category);
  const [permissionOptions, setPermissionOptions] = useState<PermissionOptions | null>(null);
  const allowOnce =
    !allowPersistentPermission ||
    (permissionOptions?.requestKey ===
      approvalOptionsKey(request.runId, request.callId, request.requestDigest) &&
      permissionOptions.ready &&
      !permissionOptions.delegationOnly);
  return (
    <article
      className="sess-dock-page"
      data-kind="approval"
      aria-label={interfaceCopy('需要确认：{{v0}}', { v0: request.action })}
    >
      <header className="sess-dock-head">
        <span className="sess-dock-icon" aria-hidden>
          <Icon size={15} />
        </span>
        <div className="sess-dock-title">
          {request.mode ? (
            <span className="sess-dock-kicker">
              {interfaceCopy('本次任务 · {{mode}}', {
                mode: interfaceCopy(approvalModeLabels[request.mode])
              })}
            </span>
          ) : null}
          <strong>
            {request.action}
            {request.target ? <span className="sess-dock-target"> · {request.target}</span> : null}
          </strong>
        </div>
        {pager}
      </header>
      <p className="sess-dock-reason">{request.reason}</p>
      {request.changes.length ? (
        <ul className="sess-dock-changes" aria-label={interfaceCopy('操作范围与参数')}>
          {request.changes.map((change, index) => (
            <li key={index}>{change}</li>
          ))}
          {request.more ? (
            <li className="sess-dock-more">
              {interfaceCopy('另有 {{count}} 项', { count: request.more })}
            </li>
          ) : null}
        </ul>
      ) : null}
      {request.fileChange ? (
        <ReviewContent
          label={interfaceCopy('修改内容')}
          sections={[
            {
              label: interfaceCopy('修改前'),
              content: request.fileChange.before ?? interfaceCopy('文件尚不存在')
            },
            { label: interfaceCopy('修改后'), content: request.fileChange.after }
          ]}
        />
      ) : null}
      {request.fileContent !== undefined ? (
        <ReviewContent
          label={request.contentLabel ?? interfaceCopy('写入内容')}
          sections={[{ content: request.fileContent }]}
        />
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
          icon={<X size={15} aria-hidden />}
          disabled={busy}
          onClick={() => onDecide('rejected')}
        >
          {interfaceCopy('拒绝')}
        </ControlButton>
        {allowOnce && (
          <ControlButton
            htmlType="button"
            className="sess-dock-button"
            color="primary"
            icon={<Check size={15} aria-hidden />}
            disabled={busy}
            onClick={() => onDecide('approved')}
          >
            {interfaceCopy('仅本次允许')}
          </ControlButton>
        )}
      </footer>
      {allowPersistentPermission && (
        <PersistentPermissionAction
          runId={request.runId}
          callId={request.callId}
          digest={request.requestDigest}
          busy={busy}
          onAllow={(offerDigest) => onDecide('remember', offerDigest)}
          onAllowTask={(offerDigest) => onDecide('task', offerDigest)}
          onOptions={setPermissionOptions}
        />
      )}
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
  const answerId = useId();
  const payload = (
    question.payload && typeof question.payload === 'object' ? question.payload : {}
  ) as {
    question?: string;
    reason?: string;
    options?: string[] | null;
    responseMode?: 'continue' | 'respond';
  };
  const options = payload.options ?? [];
  const [other, setOther] = useState(false);
  const customAnswer = !options.includes(draft) ? draft : '';
  return (
    <article
      className="sess-dock-page"
      data-kind="question"
      aria-label={interfaceCopy('待回应问题')}
      aria-busy={busy}
    >
      <header className="sess-dock-head">
        <span className="sess-dock-icon" aria-hidden>
          <MessageCircleQuestion size={15} />
        </span>
        <div className="sess-dock-title">
          {total > 1 ? (
            <span className="sess-dock-kicker">
              {interfaceCopy('已完成 {{v0}}/{{v1}}', { v0: completed, v1: total })}
            </span>
          ) : null}
          <strong>{payload.question ?? interfaceCopy('需要你的补充')}</strong>
        </div>
        {pager}
      </header>
      {payload.reason ? <p className="sess-dock-reason">{payload.reason}</p> : null}
      {options.length ? (
        <Radio.Group
          className="sess-dock-options"
          aria-label={interfaceCopy('可选回答')}
          value={other || customAnswer ? undefined : draft ? options.indexOf(draft) : undefined}
          disabled={busy || submitted}
          onChange={(event) => {
            const index = event.target.value as number;
            setOther(false);
            onDraftChange(options[index]!);
          }}
        >
          {options.map((option, index) => (
            <ChoiceInput
              type="radio"
              presentation="card"
              key={option}
              value={index}
              className="sess-dock-option"
              data-selected={draft === option && !other}
            >
              {option}
            </ChoiceInput>
          ))}
        </Radio.Group>
      ) : null}
      <div className="sess-dock-reply">
        <label htmlFor={answerId}>
          {options.length ? interfaceCopy('其他回答') : interfaceCopy('回答')}
        </label>
        <MultilineInput
          id={answerId}
          aria-label={options.length ? interfaceCopy('其他回答') : interfaceCopy('回答')}
          placeholder={options.length ? interfaceCopy('输入其他回答') : interfaceCopy('输入回答')}
          value={options.length && !other ? customAnswer : draft}
          disabled={busy || submitted}
          autoSize={{ minRows: options.length ? 1 : 3, maxRows: 8 }}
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
      {error ? (
        <p className="sess-dock-error" role="alert">
          {error}
        </p>
      ) : null}
      <footer className="sess-dock-question-footer">
        <span className="sess-dock-hint" role="status">
          {submitted
            ? interfaceCopy('已提交，正在继续…')
            : busy
              ? interfaceCopy('正在提交…')
              : total > 1
                ? interfaceCopy('还有 {{v0}} 项待填写', { v0: total - completed })
                : payload.responseMode === 'respond'
                  ? interfaceCopy('提交后继续对话')
                  : interfaceCopy('提交后继续当前任务')}
        </span>
        {payload.responseMode === 'respond' && total === 1 ? (
          <ControlButton htmlType="button" disabled={busy || submitted} onClick={onSkip}>
            {interfaceCopy('先跳过')}
          </ControlButton>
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
        <ControlButton
          htmlType="button"
          className="sess-dock-button"
          color="primary"
          disabled={busy || submitted || !canSubmit}
          onClick={onRespond}
        >
          {total > 1 ? interfaceCopy('提交全部回答') : interfaceCopy('回答')}
        </ControlButton>
      </footer>
    </article>
  );
}

export default function InteractionDock({
  questions,
  approvals,
  onAnswer,
  onDecideApproval,
  allowPersistentPermission = true,
  presentation = 'attached'
}: InteractionDockProps): JSX.Element | null {
  useTranslation();
  const { pending, errors, run } = useOnce();
  const entries: DockEntry[] = [
    ...approvals.map((request) => ({ kind: 'approval' as const, key: request.itemId, request })),
    ...questions.map((item) => ({ kind: 'question' as const, key: item.itemId, item }))
  ];
  const [focusKey, setFocusKey] = useState<string>();
  // Typed answers survive paging to another item and back.
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [submitted, setSubmitted] = useState<Record<string, boolean>>({});
  const [direction, setDirection] = useState<'next' | 'prev'>('next');
  // A resolved entry leaves; keep the reader on the entry that took its place.
  const lastIndex = useRef(0);
  const found = entries.findIndex((entry) => entry.key === focusKey);
  const index = found >= 0 ? found : Math.min(lastIndex.current, Math.max(0, entries.length - 1));
  useEffect(() => {
    lastIndex.current = index;
  }, [index]);
  const current = entries[index];
  const observationKey =
    current?.kind === 'approval'
      ? `${current.request.runId}:${current.request.callId}:${current.request.requestDigest}`
      : current?.kind === 'question'
        ? (current.item.payload as { questionId?: string } | null)?.questionId
        : undefined;
  useEffect(() => {
    if (current && observationKey) {
      const runId = current.kind === 'approval' ? current.request.runId
        : (current.item.payload as { askedByRun?: string } | null)?.askedByRun;
      productMeasurements.begin(current.kind, observationKey, runId);
    }
  }, [current?.kind, observationKey]);
  if (!entries.length) return null;
  if (!current) return null;
  const move = (delta: -1 | 1) => {
    const next = entries[index + delta];
    if (!next) return;
    setDirection(delta > 0 ? 'next' : 'prev');
    setFocusKey(next.key);
  };
  const questionGroup =
    current.kind === 'question'
      ? questions.filter((item) => {
          const payload = item.payload as {
            askedByRun?: string;
            sourceInputSeq?: number;
            responseMode?: string;
          } | null;
          const active = current.item.payload as {
            askedByRun?: string;
            sourceInputSeq?: number;
            responseMode?: string;
          } | null;
          return (
            item.itemId === current.item.itemId ||
            (!!active?.askedByRun &&
              payload?.askedByRun === active.askedByRun &&
              payload?.sourceInputSeq === active.sourceInputSeq &&
              (payload?.responseMode ?? 'continue') === (active.responseMode ?? 'continue'))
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
    <section
      className="sess-dock"
      data-presentation={presentation}
      aria-label={interfaceCopy('待你处理')}
      data-direction={direction}
    >
      {current.kind === 'approval' ? (
        <ApprovalPage
          allowPersistentPermission={allowPersistentPermission}
          key={current.key}
          request={current.request}
          pager={pager}
          busy={!!pending[current.key]}
          error={errors[current.key]}
          onDecide={(decision, offerDigest) =>
            void run(
              current.key,
              async () => {
                await (offerDigest
                  ? onDecideApproval(current.request, decision, offerDigest)
                  : onDecideApproval(current.request, decision));
                if (observationKey) productMeasurements.handled('approval', observationKey);
                productMeasurements.handled('attention', current.key);
              },
              interfaceCopy('确认未送达，请重试。')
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
          completed={questionGroup.filter((item) => !!drafts[item.itemId]?.trim()).length}
          submitted={!!submitted[groupKey]}
          onNextUnanswered={() => {
            const next = questionGroup.find(
              (item) => item.itemId !== current.key && !drafts[item.itemId]?.trim()
            );
            if (next) setFocusKey(next.itemId);
          }}
          canSubmit={canSubmit}
          draft={drafts[current.key] ?? ''}
          onDraftChange={(draft) => setDrafts((prior) => ({ ...prior, [current.key]: draft }))}
          onSkip={() =>
            void run(
              groupKey,
              async () => {
                if (submitted[groupKey]) return;
                await onAnswer([
                  {
                    item: current.item,
                    answer: '这次先跳过，不用追问，也不要把跳过当成我的长期偏好。'
                  }
                ]);
                productMeasurements.handled('attention', current.key);
                setSubmitted((prior) => ({ ...prior, [groupKey]: true }));
              },
              interfaceCopy('回应未发送，请重试。')
            )
          }
          onRespond={() =>
            void run(
              groupKey,
              async () => {
                if (submitted[groupKey] || !canSubmit) return;
                await onAnswer(
                  questionGroup.map((item) => ({ item, answer: drafts[item.itemId]!.trim() }))
                );
                for (const item of questionGroup) {
                  productMeasurements.handled('attention', item.itemId);
                }
                setSubmitted((prior) => ({ ...prior, [groupKey]: true }));
              },
              interfaceCopy('回应未发送，请重试。')
            )
          }
        />
      )}
    </section>
  );
}
