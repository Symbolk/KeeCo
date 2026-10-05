/**
 * 统一 Session — SessionTimeline: the natural-alternation timeline (US10;
 * UX §5). Renders semantic items from the ONE session view store — user
 * user messages, agent replies with live preview fragments, calls (RunTree),
 * answered questions, artifacts, plans, surfaces and notices — never
 * a second message list. Scroll-follow stays pinned within 96px of the
 * bottom; anything further shows the 有新内容 affordance and never yanks the
 * reading anchor.
 */

import type { JSX, ReactNode } from 'react';

import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Check, ChevronDown, Lightbulb, ListChecks, Loader2, User } from 'lucide-react';
import RunTree from './RunTree';
import { parallelDelegations } from './callPresentation';
import ProcessDisclosure from './ProcessDisclosure';
import { ToolDraftCard, TurnLiveStatus } from './LiveActivity';
import {
  presentationEntries,
  timeOf,
  type PresentationEntry,
  type TimelineEntry,
  type TurnEntry
} from './timelinePresentation';
import SurfaceRenderer from './SurfaceRenderer';
import SkillUpgradeItem from './SkillUpgradeItem';
import SessionMessageText from './SessionMessageText';
import { SessionAttachment } from './SessionAttachment';
import { ArtifactCard } from './ArtifactCard';
import { SessionResourceName } from './SessionResourceName';
import { resourceVersionLabel } from './artifactPayload';
import { useStreamReveal } from './useStreamReveal';
import { orderedItems, previewText, previewPhase, type SessionViewState } from './sessionReducer';
import type { SessionItemView, SessionSurfaceView } from './types';

interface SessionTimelineProps {
  children?: ReactNode;
  state: SessionViewState;
  draft: boolean;
  onSurfaceApplied: () => void;
  /** Opens a file in the artifact panel. */
  onOpenArtifact?: (resourceId: string) => void;
}

interface ItemPayload {
  attachmentVersionIds?: string[];
  excerpt?: string;
  inputSeq?: number;
  rejected?: boolean;
  reason?: string;
  summary?: string;
  objective?: string;
  steps?: { text: string; status: string }[];
  text?: string;
  reasoning?: string;
  question?: string;
  answer?: string;
  surface?: SessionSurfaceView;
  surfaceId?: string;
  resourceId?: string;
  versionRef?: string;
  digest?: string;
  status?: string;
  skillUpgradeId?: string;
  failure?: { code?: string; message?: string } | null;
  lastEventType?: string;
  modelMessageProjection?: boolean;
  interrupted?: boolean;
  blocking?: string;
  stopEpoch?: number;
  // Delivery manifests (one stable item per manifest; partial receipts honest).
  manifestId?: string;
  items?: { resourceId: string; versionRef: string; digest: string }[];
  targets?: { targetId: string; kind: string; destination: string }[];
  receipts?: { targetId: string; outcome: string }[];
  // Resource notices: links and content relations.
  relation?: string;
  fromContentRef?: string;
  toContentRef?: string;
  staled?: boolean;
  linkId?: string;
}

const payloadOf = (item: SessionItemView): ItemPayload =>
  (item.payload && typeof item.payload === 'object' ? item.payload : {}) as ItemPayload;

function failureText(payload: ItemPayload): string {
  if (
    payload.failure?.code === 'provider_timeout' ||
    /^model provider timed out after \d+ms$/.test(payload.failure?.message ?? '')
  )
    return '模型响应超时，请重新发送。';
  return payload.failure?.message ?? '执行失败。';
}

function UserMessageItem({ item }: { item: SessionItemView }): JSX.Element {
  const payload = payloadOf(item);
  return (
    <div className="sess-message" data-role="user">
      <span className="sess-message-role">
        <User size={12} aria-hidden /> 我
      </span>
      <div className="sess-message-bubble">
        {payload.text ?? payload.excerpt ?? `输入 #${payload.inputSeq ?? '—'}`}
      </div>
      {Array.isArray(payload.attachmentVersionIds) && payload.attachmentVersionIds.length ? (
        <div className="sess-attachments" aria-label="消息附件">
          {payload.attachmentVersionIds
            .filter((id) => typeof id === 'string')
            .map((id) => (
              <SessionAttachment key={id} attachmentId={id} />
            ))}
        </div>
      ) : null}
      {payload.rejected ? (
        <span className="sess-item-flag" role="note">
          {payload.reason === 'steer_not_supported'
            ? '当前执行流程无法在运行中接收补充。请将这条消息排入下一轮。'
            : '该输入未被接纳'}
        </span>
      ) : null}
    </div>
  );
}

function AgentMessageItem({
  item,
  preview,
  previewReasoning,
  phase
}: {
  item?: SessionItemView;
  preview?: string;
  previewReasoning?: string;
  phase?: ReturnType<typeof previewPhase>;
}): JSX.Element {
  const payload = item ? payloadOf(item) : {};
  const text = preview ?? payload.text ?? payload.summary;
  const reasoning = previewReasoning ?? payload.reasoning;
  const streaming = preview !== undefined && phase === 'streaming';
  return (
    <div className="sess-message" data-role="agent">
      {reasoning ? (
        <details className="sess-reasoning" open={streaming && !text ? true : undefined}>
          <summary>
            <Lightbulb size={14} aria-hidden />
            <span>思考过程</span>
          </summary>
          <SessionMessageText text={reasoning} streaming={streaming} />
        </details>
      ) : null}
      <div className="sess-message-bubble">
        {text ? (
          <SessionMessageText text={text} streaming={streaming} />
        ) : reasoning ? null : preview !== undefined ? (
          '正在同步回复…'
        ) : payload.status === 'failed' ? (
          failureText(payload)
        ) : payload.status === 'canceled' ? (
          '已停止。'
        ) : (
          '本轮没有文本回复。'
        )}
      </div>
      {preview !== undefined && phase !== 'streaming' ? (
        <span className="sess-item-flag" role="note">
          {phase === 'recovering'
            ? '流式片段不完整，完成后将同步已保存的回复。'
            : phase === 'uncertain'
              ? '结果待核对，以上为未确认内容。'
              : phase === 'interrupted'
                ? '输出已中断，以上为未确认内容。'
                : phase === 'offline'
                  ? '连接已断开，重新连接后核对内容。'
                  : '正在读取已保存的回复。'}
        </span>
      ) : null}
      {payload.interrupted ? (
        <span className="sess-item-flag" role="note">
          {payload.status === 'cancelled'
            ? '已停止，以上为部分内容。'
            : '回复中断，以上为部分内容。'}
        </span>
      ) : null}
    </div>
  );
}

const PLAN_STATUS: Record<string, string> = {
  completed: '已完成',
  in_progress: '进行中'
};

/** `live`: the plan of the running turn, kept above its status line. */
function PlanItem({ item, live }: { item: SessionItemView; live?: boolean }): JSX.Element {
  const payload = payloadOf(item);
  const steps = payload.steps ?? [];
  const done = steps.filter((step) => step.status === 'completed').length;
  const objective = payload.text ?? payload.objective ?? payload.summary;
  return (
    <section
      className="sess-plan"
      data-status={payload.status ?? 'active'}
      data-live={live || undefined}
      aria-label="计划"
    >
      <div className="sess-plan-head">
        <ListChecks size={15} aria-hidden />
        <strong>计划</strong>
        {steps.length ? (
          <span className="sess-plan-progress">
            {done}/{steps.length}
          </span>
        ) : null}
      </div>
      {steps.length ? (
        <div className="sess-plan-bar" aria-hidden>
          <span style={{ width: `${(done / steps.length) * 100}%` }} />
        </div>
      ) : null}
      {objective ? <p className="sess-plan-objective">{objective}</p> : null}
      {steps.length ? (
        <ol className="sess-plan-steps">
          {steps.map((step, index) => (
            <li key={index} data-status={step.status}>
              <span className="sess-plan-mark" aria-hidden>
                {step.status === 'completed' ? (
                  <Check size={11} strokeWidth={2.5} />
                ) : step.status === 'in_progress' && live ? (
                  <Loader2 size={11} strokeWidth={2.5} className="sess-spinner" />
                ) : null}
              </span>
              <span className="sess-sr-only">{PLAN_STATUS[step.status] ?? '待处理'}</span>
              <span className="sess-plan-text">{step.text}</span>
            </li>
          ))}
        </ol>
      ) : null}
    </section>
  );
}

/** One author per turn; the process folds once the turn settles. */
/** One author per turn; the process folds once the turn settles. While it
 * runs, its plan and a single live status line stay at the bottom. */
function AgentTurn({
  turn,
  renderEntry,
  state,
  items
}: {
  turn: TurnEntry;
  renderEntry: (entry: TimelineEntry) => JSX.Element | null;
  state: SessionViewState;
  items: readonly SessionItemView[];
}): JSX.Element {
  const answer = turn.answer ? renderEntry(turn.answer) : null;
  const body =
    !!turn.process ||
    turn.inline.length > 0 ||
    !!answer ||
    turn.surfaces.length > 0 ||
    turn.files.length > 0 ||
    !!turn.plan;
  if (!body && !turn.running) return <>{turn.notices.map(renderEntry)}</>;
  return (
    <article
      className="sess-turn"
      aria-label="KeeCo 的回复"
      data-running={turn.running || undefined}
    >
      <div className="sess-turn-head">
        <span className="sess-turn-mark" aria-hidden />
        <span className="sess-turn-name">KeeCo</span>
      </div>
      {turn.process ? (
        <ProcessDisclosure process={turn.process}>
          {turn.process.entries.map(renderEntry)}
        </ProcessDisclosure>
      ) : (
        turn.inline.map(renderEntry)
      )}
      {turn.plan?.kind === 'item' ? <PlanItem item={turn.plan.item} live /> : null}
      {answer}
      {turn.surfaces.map(renderEntry)}
      {turn.files.length ? (
        <div className="sess-turn-files" aria-label="本轮产物">
          {turn.files.map(renderEntry)}
        </div>
      ) : null}
      {turn.running ? (
        <TurnLiveStatus
          live={turn.live ?? { kind: 'thinking' }}
          startedAt={turn.startedAt}
          state={state}
          items={items}
        />
      ) : null}
      {turn.notices.map(renderEntry)}
    </article>
  );
}

export default function SessionTimeline({
  state,
  draft,
  onSurfaceApplied,
  onOpenArtifact,
  children
}: SessionTimelineProps): JSX.Element {
  const scrollRef = useRef<HTMLDivElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  const [pinned, setPinned] = useState(true);
  const [newContent, setNewContent] = useState(false);
  const previousContent = useRef<{
    items: SessionItemView[];
    previews: Record<string, string>;
    ready: boolean;
  }>(undefined);
  const followThreshold = 96;

  const items = useMemo(() => orderedItems(state), [state]);
  const entries = useMemo(() => presentationEntries(state), [state]);
  const parallel = useMemo(() => parallelDelegations(items), [items]);
  // A file is shown as its final result everywhere in the conversation.
  const latestArtifacts = useMemo(() => {
    const latest = new Map<string, SessionItemView>();
    for (const item of items) {
      const resourceId = payloadOf(item).resourceId;
      if (item.kind === 'artifact_version' && resourceId) latest.set(resourceId, item);
    }
    return latest;
  }, [items]);
  const previewTargets = useMemo(
    () =>
      Object.fromEntries(
        Object.entries(state.previews).map(([id, preview]) => [
          id,
          { text: previewText(state, id), epoch: preview.streamEpoch }
        ])
      ),
    [state.previews]
  );
  const visiblePreviews = useStreamReveal(previewTargets);
  const contentSignature = JSON.stringify([
    items.length,
    items.map((item) => [item.itemId, item.revision]),
    Object.values(visiblePreviews).map((preview) => [preview.epoch, preview.text.length]),
    Object.keys(state.previews).map((id) => previewText(state, id, 'reasoning').length),
    Object.keys(state.previews).map((id) => previewText(state, id, 'tool').length),
    state.inputs.length
  ]);
  // Incoming data, not reveal animation, scrolling, or an expanded disclosure.
  const receivedPreviews = useMemo(
    () =>
      Object.fromEntries(
        Object.keys(state.previews).flatMap((id) =>
          (['text', 'reasoning', 'tool'] as const).map((kind) => [
            `${id}:${kind}`,
            previewText(state, id, kind)
          ])
        )
      ),
    [state.previews]
  );

  useEffect(() => {
    const node = scrollRef.current;
    if (!node) return;
    const onScroll = () => {
      const distance = node.scrollHeight - node.scrollTop - node.clientHeight;
      const pinnedNow = distance <= followThreshold;
      setPinned(pinnedNow);
      if (pinnedNow) setNewContent(false);
    };
    node.addEventListener('scroll', onScroll, { passive: true });
    return () => node.removeEventListener('scroll', onScroll);
  }, []);

  useLayoutEffect(() => {
    const node = scrollRef.current;
    if (!node) return;
    const previous = previousContent.current;
    if (previous?.ready && !pinned) {
      const known = new Map(previous.items.map((item) => [item.itemId, item.revision]));
      const lastKnownIndex = items.findLastIndex((item) => known.has(item.itemId));
      const changed = items.some(
        (item) => known.has(item.itemId) && known.get(item.itemId) !== item.revision
      );
      const appended = items.some(
        (item, index) => !known.has(item.itemId) && index > lastKnownIndex
      );
      if (
        changed ||
        appended ||
        Object.entries(receivedPreviews).some(
          ([key, text]) => text.length > 0 && text !== previous.previews[key]
        )
      )
        setNewContent(true);
    }
    previousContent.current = {
      items,
      previews: receivedPreviews,
      ready: state.status === 'ready'
    };
  }, [items, receivedPreviews, state.status, state.previews, pinned]);

  useLayoutEffect(() => {
    const node = scrollRef.current;
    if (node && pinned) node.scrollTop = node.scrollHeight;
  }, [contentSignature, pinned]);

  // File names/previews can resolve after the timeline item itself. Preserve
  // bottom-follow for that layout change without moving a reader who scrolled up.
  useEffect(() => {
    if (!contentRef.current || typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(() => {
      const node = scrollRef.current;
      if (node && pinned) node.scrollTop = node.scrollHeight;
    });
    observer.observe(contentRef.current);
    if (scrollRef.current) observer.observe(scrollRef.current);
    return () => observer.disconnect();
  }, [pinned]);

  const streamingItemIds = Object.keys(state.previews);
  const lastEntry = entries.at(-1);
  // Between sending and the first visible step, the reply still has an author.
  const awaitingReply =
    state.liveRun != null &&
    lastEntry?.kind === 'item' &&
    lastEntry.item.kind === 'user_message' &&
    !entries.some((entry) => entry.kind === 'turn' && entry.running);
  const awaitingSince = lastEntry?.kind === 'item' ? timeOf(lastEntry.item) : undefined;

  const renderEntry = (entry: PresentationEntry): JSX.Element | null => {
    if (entry.kind === 'turn')
      return (
        <AgentTurn
          key={entry.key}
          turn={entry}
          renderEntry={renderEntry}
          state={state}
          items={items}
        />
      );
    if (entry.kind === 'preview' && state.previews[entry.itemId]?.tool)
      return <ToolDraftCard key={entry.itemId} state={state} itemId={entry.itemId} items={items} />;
    if (entry.kind === 'preview') {
      const fragment = visiblePreviews[entry.itemId]?.text;
      const reasoning = previewText(state, entry.itemId, 'reasoning');
      return fragment || reasoning || previewPhase(state, entry.itemId) === 'recovering' ? (
        <AgentMessageItem
          key={entry.itemId}
          preview={fragment ?? ''}
          previewReasoning={reasoning}
          phase={previewPhase(state, entry.itemId)}
        />
      ) : null;
    }
    const item = entry.item;
    const payload = payloadOf(item);
    if (
      payload.lastEventType === 'run.settled' &&
      ['failed', 'canceled', 'cancelled'].includes(payload.status ?? '')
    )
      return (
        <p key={item.itemId} className="sess-notice-item" role="status">
          {payload.status === 'failed' ? failureText(payload) : '已停止。'}
        </p>
      );
    switch (item.kind) {
      case 'user_message':
        return <UserMessageItem key={item.itemId} item={item} />;
      case 'agent_message':
        return <AgentMessageItem key={item.itemId} item={item} />;
      case 'call':
        return (
          <RunTree
            key={item.itemId}
            item={item}
            children={items.filter(
              (child) => child.kind === 'call' && child.parentItemId === item.itemId
            )}
            descendants={items}
            parallel={parallel}
          />
        );
      case 'question': {
        const payload = payloadOf(item);
        const answered = payload.status === 'resolved' || payload.status === 'answered';
        const stopped =
          payload.blocking === 'run' &&
          payload.stopEpoch !== undefined &&
          state.session &&
          payload.stopEpoch < state.session.stopEpoch;
        // Open questions are answered in the card above the composer.
        if (!answered && !stopped) return null;
        return (
          <section
            key={item.itemId}
            className="sess-activity"
            data-status={answered ? 'completed' : 'waiting'}
            aria-label={answered ? '已回应' : '等待回应'}
          >
            <div className="sess-activity-head">
              {!answered && !stopped ? <span className="sess-spinner" aria-hidden /> : null}
              <span className="sess-activity-summary">
                {payload.question ?? '需要你的回应'}
                {stopped && !answered ? ' · 已停止等待' : ''}
                {answered
                  ? ` · 已回应${typeof payload.answer === 'string' ? `：${payload.answer}` : ''}`
                  : ''}
              </span>
            </div>
          </section>
        );
      }
      case 'surface': {
        const payload = payloadOf(item);
        if (payload.surface) {
          return (
            <SurfaceRenderer
              key={item.itemId}
              surface={payload.surface}
              onApplied={onSurfaceApplied}
            />
          );
        }
        return (
          <section
            key={item.itemId}
            className="sess-activity"
            data-status="ended"
            aria-label="动态界面"
          >
            <div className="sess-activity-head">
              <span className="sess-activity-summary">交互内容已更新，请打开最新界面查看。</span>
            </div>
          </section>
        );
      }
      case 'artifact_version': {
        const resourceId = payloadOf(item).resourceId;
        return (
          <ArtifactCard
            key={item.itemId}
            item={(resourceId && latestArtifacts.get(resourceId)) || item}
            onOpen={onOpenArtifact}
          />
        );
      }
      case 'delivery': {
        const payload = payloadOf(item);
        const statusLabel =
          payload.status === 'completed'
            ? '已完成'
            : payload.status === 'partial'
              ? '部分完成'
              : payload.status === 'failed'
                ? '发送失败'
                : payload.status === 'executing'
                  ? '发送中'
                  : payload.status === 'approved'
                    ? '已确认，待发送'
                    : '待确认';
        const receiptsByTarget = new Map(
          (payload.receipts ?? []).map((receipt) => [receipt.targetId, receipt.outcome])
        );
        return (
          <section
            key={item.itemId}
            className="sess-activity"
            data-status={
              payload.status === 'completed'
                ? 'ended'
                : payload.status === 'failed'
                  ? 'error'
                  : 'waiting'
            }
            aria-label="交付"
          >
            <div className="sess-activity-head">
              <span className="sess-activity-summary">
                交付 · {statusLabel} · {(payload.items ?? []).length} 项内容 ·{' '}
                {(payload.targets ?? []).length} 个目标
              </span>
            </div>
            {(payload.items ?? []).length ? (
              <ul className="sess-delivery-items">
                {(payload.items ?? []).map((entry) => (
                  <li key={`${entry.resourceId}@${entry.versionRef}`}>
                    <SessionResourceName
                      sessionId={item.sessionId}
                      resourceId={entry.resourceId}
                      versionRef={entry.versionRef}
                    />{' '}
                    · {resourceVersionLabel(entry.versionRef)}
                  </li>
                ))}
              </ul>
            ) : null}
            {(payload.targets ?? []).length ? (
              <ul className="sess-delivery-targets">
                {(payload.targets ?? []).map((target) => {
                  const outcome = receiptsByTarget.get(target.targetId);
                  return (
                    <li
                      key={target.targetId}
                      data-outcome={
                        outcome ??
                        (['completed', 'failed'].includes(payload.status ?? '')
                          ? 'unknown'
                          : 'pending')
                      }
                    >
                      {target.kind} · {target.destination} ·{' '}
                      {outcome === 'succeeded'
                        ? '已送达'
                        : outcome === 'failed'
                          ? '发送失败'
                          : outcome === 'unknown'
                            ? '结果待核对'
                            : ['completed', 'failed'].includes(payload.status ?? '')
                              ? '结果待核对'
                              : '待发送'}
                    </li>
                  );
                })}
              </ul>
            ) : null}
          </section>
        );
      }
      case 'resource_notice': {
        const payload = payloadOf(item);
        // Content relations carry their own honest summary (supersedes
        // invalidates older-version validations).
        // An update only matters here when earlier checks no longer hold.
        if (payload.fromContentRef || payload.relation === 'supersedes') {
          return payload.staled ? (
            <p key={item.itemId} className="sess-notice-item" data-kind="resource_notice">
              文件已更新。 依赖旧版本的验证需要重新检查。
            </p>
          ) : null;
        }
        if (payload.lastEventType === 'resource.unlinked') {
          return (
            <p key={item.itemId} className="sess-notice-item" data-kind="resource_notice">
              已移除文件引用。
            </p>
          );
        }
        if (
          items.some(
            (candidate) =>
              candidate.kind === 'artifact_version' &&
              payloadOf(candidate).resourceId === payload.resourceId &&
              payloadOf(candidate).versionRef === payload.versionRef
          )
        )
          return null;
        return (
          <p key={item.itemId} className="sess-notice-item" data-kind="resource_notice">
            <SessionResourceName
              sessionId={item.sessionId}
              resourceId={payload.resourceId}
              versionRef={payload.versionRef}
            />{' '}
            已加入会话。
          </p>
        );
      }
      case 'plan':
        return <PlanItem key={item.itemId} item={item} />;
      default:
        if (payloadOf(item).modelMessageProjection) {
          const payload = payloadOf(item);
          return payload.status === 'failed' || payload.status === 'canceled' ? (
            <p key={item.itemId} className="sess-notice-item" role="status">
              {payload.status === 'canceled' ? '已停止。' : failureText(payload)}
            </p>
          ) : null;
        }
        if (payloadOf(item).skillUpgradeId)
          return (
            <div key={item.itemId}>
              <p className="sess-notice-item">{payloadOf(item).text ?? payloadOf(item).summary}</p>
              <SkillUpgradeItem
                item={item}
                requestId={payloadOf(item).skillUpgradeId!}
                onChanged={onSurfaceApplied}
              />
            </div>
          );
        // notice / resource_notice and any future kind: readable line.
        return (
          <p key={item.itemId} className="sess-notice-item" data-kind={item.kind}>
            {payloadOf(item).text ?? payloadOf(item).summary ?? item.kind}
          </p>
        );
    }
  };

  return (
    <div className="sess-scroll" ref={scrollRef} tabIndex={-1} aria-label="会话时间线">
      <div className="sess-column" ref={contentRef}>
        {(draft || state.status === 'ready') && items.length === 0 && !streamingItemIds.length ? (
          <div className="sess-empty">
            <h2>{draft ? '从这里开始' : '暂无可展示的记录'}</h2>
            <p>{draft ? '输入消息或任务。' : '当前没有可见消息，可以继续发送。'}</p>
          </div>
        ) : null}
        {!draft && ['idle', 'loading'].includes(state.status) && !items.length ? (
          <p className="sess-muted" role="status">
            正在读取会话记录…
          </p>
        ) : null}

        {entries.map(renderEntry)}
        {awaitingReply ? (
          <AgentTurn
            turn={{
              kind: 'turn',
              key: 'awaiting',
              inline: [],
              surfaces: [],
              files: [],
              notices: [],
              running: true,
              live: { kind: 'thinking' },
              ...(awaitingSince !== undefined ? { startedAt: awaitingSince } : {})
            }}
            renderEntry={renderEntry}
            state={state}
            items={items}
          />
        ) : null}

        {children}
      </div>
      {!pinned ? (
        <button
          type="button"
          className="sess-new-content"
          onClick={() => {
            const node = scrollRef.current;
            if (node) node.scrollTop = node.scrollHeight;
            setPinned(true);
            setNewContent(false);
          }}
        >
          <ChevronDown size={12} aria-hidden /> {newContent ? '有新内容' : '滚动到底部'}
        </button>
      ) : null}
    </div>
  );
}
