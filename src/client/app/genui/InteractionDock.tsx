import { ReviewContent } from '@keeco/components/basic/ReviewContent';
import { productMeasurements } from '@keeco/shared/telemetry/product';
import { hasMobileNativeCarrier } from '../../shared/api/mobileNativeTransport';
import { useTranslation } from 'react-i18next';
import { interfaceCopy } from '@keeco/shared/interfaceCopy';
import { Button as ControlButton } from '@keeco/components/basic/Controls';
import {
  PersistentPermissionAction,
  approvalOptionsKey,
  type PermissionOptions
} from '../permissions/PersistentPermissionAction';
import AskQuestion from './AskQuestion';
import { SKIPPED_QUESTION_ANSWER } from './questionAnswer';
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

import { useEffect, useRef, useState } from 'react';
import { Check, X, ChevronLeft, ChevronRight } from 'lucide-react';
import type { SessionItemView } from '../session/types';
import type { ApprovalRequest } from './approvalPresentation';
import { toolIcon } from '../session/tool-presentation/ToolSummaryRow';
import type { ConnectionInteractionView, ConnectionInteractionResponse } from '@keeco/contracts';
import { PluginSurface } from '@keeco/components/advanced/PluginSurface';

interface InteractionDockProps {
  presentation?: 'attached' | 'inline';
  allowPersistentPermission?: boolean;
  questions: SessionItemView[];
  approvals: ApprovalRequest[];
  connections?: ConnectionInteractionView[];
  onDecideConnection?: (
    request: ConnectionInteractionView,
    response: ConnectionInteractionResponse
  ) => void | Promise<void>;
  onAnswer: (answers: { item: SessionItemView; answer: string }[]) => void | Promise<void>;
  onDecideApproval: (
    request: ApprovalRequest,
    decision: 'approved' | 'rejected' | 'remember' | 'task',
    offerDigest?: string
  ) => void | Promise<void>;
}

type DockEntry =
  | { kind: 'connection'; key: string; request: ConnectionInteractionView }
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
  const taskPrimary =
    allowPersistentPermission &&
    permissionOptions?.requestKey ===
      approvalOptionsKey(request.runId, request.callId, request.requestDigest) &&
    permissionOptions.taskPrimary;
  const decisions = (
    <>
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
          {...(taskPrimary ? { variant: 'outlined' as const } : { type: 'primary' as const })}
          icon={<Check size={15} aria-hidden />}
          disabled={busy || request.unavailable}
          onClick={() => onDecide('approved')}
        >
          {interfaceCopy('仅本次允许')}
        </ControlButton>
      )}
    </>
  );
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
          <strong>
            {request.action}
            {request.target ? <span className="sess-dock-target"> · {request.target}</span> : null}
          </strong>
        </div>
        <span className="sess-decision-status">{interfaceCopy('需要批准')}</span>
        {pager}
      </header>
      {request.executor && <p>{interfaceCopy('申请执行者：{{v0}}', { v0: request.executor })}</p>}
      {request.unavailable && (
        <p className="sess-dock-error" role="alert">
          {interfaceCopy('调用内容暂时无法读取')}
        </p>
      )}
      {request.reason ? <p className="sess-dock-reason">{request.reason}</p> : null}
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
      {allowPersistentPermission ? (
        <PersistentPermissionAction
          runId={request.runId}
          callId={request.callId}
          digest={request.requestDigest}
          busy={busy || !!request.unavailable}
          onAllow={(offerDigest) => onDecide('remember', offerDigest)}
          onAllowTask={(offerDigest) => onDecide('task', offerDigest)}
          onOptions={setPermissionOptions}
        >
          {decisions}
        </PersistentPermissionAction>
      ) : (
        <footer className="sess-dock-actions">{decisions}</footer>
      )}
    </article>
  );
}

export default function InteractionDock({
  questions,
  approvals,
  connections = [],
  onDecideConnection,
  onAnswer,
  onDecideApproval,
  allowPersistentPermission = true,
  presentation = 'attached'
}: InteractionDockProps): JSX.Element | null {
  useTranslation();
  const { pending, errors, run } = useOnce();
  const entries: DockEntry[] = [
    ...approvals.map((request) => ({ kind: 'approval' as const, key: request.itemId, request })),
    ...connections.map((request) => ({
      kind: 'connection' as const,
      key: `connection:${request.runId}:${request.id}`,
      request
    })),
    ...questions.map((item) => ({ kind: 'question' as const, key: item.itemId, item }))
  ];
  const [focusKey, setFocusKey] = useState<string>();
  // Typed answers survive paging to another item and back.
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [connectionChoices, setConnectionChoices] = useState<
    Record<string, { connectionId: string; connected?: boolean }>
  >({});
  const [submitted, setSubmitted] = useState<Record<string, boolean>>({});
  const [direction, setDirection] = useState<'next' | 'prev'>('next');
  // A resolved entry leaves; keep the reader on the entry that took its place.
  const lastIndex = useRef(0);
  const found = entries.findIndex((entry) => entry.key === focusKey);
  const index = found >= 0 ? found : Math.min(lastIndex.current, Math.max(0, entries.length - 1));
  const current = entries[index];
  const currentKey = current?.key;
  useEffect(() => {
    lastIndex.current = index;
    setFocusKey(currentKey);
  }, [index, currentKey]);
  const observationKey =
    current?.kind === 'approval'
      ? `${current.request.runId}:${current.request.callId}:${current.request.requestDigest}`
      : current?.kind === 'question'
        ? (current.item.payload as { questionId?: string } | null)?.questionId
        : undefined;
  useEffect(() => {
    if (current && current.kind !== 'connection' && observationKey) {
      const runId =
        current.kind === 'approval'
          ? current.request.runId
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
  const approvalKey =
    current.kind === 'approval'
      ? approvalOptionsKey(
          current.request.runId,
          current.request.callId,
          current.request.requestDigest
        )
      : '';
  const pager = <Pager index={index} total={entries.length} onMove={move} />;
  return (
    <section
      className="sess-dock"
      data-kind={current.kind}
      data-presentation={presentation}
      aria-label={interfaceCopy('待你处理')}
      data-direction={direction}
    >
      {current.kind === 'approval' ? (
        <ApprovalPage
          allowPersistentPermission={allowPersistentPermission && !hasMobileNativeCarrier()}
          key={current.key}
          request={current.request}
          pager={pager}
          busy={!!pending[approvalKey] || !!submitted[approvalKey]}
          error={errors[approvalKey]}
          onDecide={(decision, offerDigest) =>
            void run(
              approvalKey,
              async () => {
                if (
                  submitted[approvalKey] ||
                  (decision !== 'rejected' && current.request.unavailable)
                )
                  return;
                await (offerDigest
                  ? onDecideApproval(current.request, decision, offerDigest)
                  : onDecideApproval(current.request, decision));
                setSubmitted((prior) => ({ ...prior, [approvalKey]: true }));
                if (observationKey) productMeasurements.handled('approval', observationKey);
                productMeasurements.handled('attention', current.key);
              },
              interfaceCopy('确认未送达，请重试。')
            )
          }
        />
      ) : current.kind === 'connection' ? (
        <article className="sess-dock-page" key={current.key}>
          <header className="sess-dock-head">{pager}</header>
          <PluginSurface
            slot="session.connection-required"
            id="connections.required"
            connection={{
              request: current.request,
              selectedConnectionId: connectionChoices[current.key]?.connectionId,
              selectedConnected: connectionChoices[current.key]?.connected,
              onSelect: (connectionId, connected) =>
                setConnectionChoices((previous) => ({
                  ...previous,
                  [current.key]: { connectionId, connected }
                })),
              busy: !!pending[current.key],
              error: errors[current.key],
              onRespond: (response) =>
                run(
                  current.key,
                  async () => {
                    if (!onDecideConnection) throw new Error(interfaceCopy('连接交互暂不可用'));
                    await onDecideConnection(current.request, response);
                  },
                  interfaceCopy('连接答复未送达，请重试')
                )
            }}
          />
        </article>
      ) : (
        <AskQuestion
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
                    answer: SKIPPED_QUESTION_ANSWER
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
