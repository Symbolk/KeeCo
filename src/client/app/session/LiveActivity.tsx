/** What a running turn is doing right now: the call the model is still
 * writing, and one status line at the bottom of the turn. */
import { useEffect, useMemo, useState, type JSX } from 'react';
import { officeDocumentName, record } from './callPresentation';
import { previewText, type SessionViewState } from './sessionReducer';
import type { LiveActivity } from './timelinePresentation';
import { describeToolDraft, type ToolDraftView } from './toolDraft';
import type { SessionItemView } from './types';
import { toolIcon } from './zcode/ToolSummaryRow';

const TAIL_LINES = 12;
const TAIL_LINE_WIDTH = 240;
const REPLY_STALL_MS = 4000;

function draftView(
  state: SessionViewState,
  itemId: string,
  items: readonly SessionItemView[]
): ToolDraftView {
  const sessionId = state.session?.id ?? '';
  const raw = previewText(state, itemId, 'tool');
  return describeToolDraft(state.previews[itemId]?.tool?.name, raw, (id) =>
    officeDocumentName(id, sessionId, items)
  );
}

/** A tool call the model is still writing, e.g. a page being authored. */
export function ToolDraftCard({
  state,
  itemId,
  items
}: {
  state: SessionViewState;
  itemId: string;
  items: readonly SessionItemView[];
}): JSX.Element {
  const view = draftView(state, itemId, items);
  const Icon = toolIcon(view.category);
  const tail = useMemo(
    () =>
      view.body
        ?.split('\n')
        .slice(-TAIL_LINES)
        .map((line) =>
          line.length > TAIL_LINE_WIDTH ? `${line.slice(0, TAIL_LINE_WIDTH)}…` : line
        )
        .join('\n'),
    [view.body]
  );
  return (
    <section
      className="sess-draft"
      aria-label={`${view.headline}${view.target ? ` ${view.target}` : ''}`}
    >
      <div className="sess-draft-head">
        <Icon size={16} aria-hidden />
        <span className="sess-draft-headline">{view.headline}</span>
        {view.target ? <span className="sess-tool-subject">{view.target}</span> : null}
        {view.size ? (
          <span className="sess-draft-meta">
            {view.size} · {view.lines} 行
          </span>
        ) : null}
      </div>
      {tail !== undefined ? (
        <pre className="sess-draft-body" aria-hidden>
          <code>{tail}</code>
        </pre>
      ) : null}
    </section>
  );
}

export function elapsedLabel(ms: number): string {
  const seconds = Math.max(0, Math.floor(ms / 1000));
  if (seconds < 60) return `${seconds} 秒`;
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes} 分 ${String(seconds % 60).padStart(2, '0')} 秒`;
  return `${Math.floor(minutes / 60)} 小时 ${String(minutes % 60).padStart(2, '0')} 分`;
}

function useNow(intervalMs: number): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), intervalMs);
    return () => clearInterval(timer);
  }, [intervalMs]);
  return now;
}

export function liveLabel(live: LiveActivity): { label: string } {
  switch (live.kind) {
    case 'approval':
      return { label: '等待确认' };
    case 'draft':
      return { label: '正在准备' };
    case 'call':
      return { label: '正在执行' };
    case 'reply':
      return { label: '正在回复' };
    case 'thinking':
      return { label: '正在思考' };
  }
}

export function turnRuntimeInfo(items: readonly SessionItemView[], runIds: readonly string[]) {
  let modelName: string | undefined;
  let inputTokens: number | undefined;
  let outputTokens: number | undefined;
  let cacheReadTokens: number | undefined;
  let cacheUsageComplete = true;
  for (const item of items) {
    const payload = record(item.payload);
    if (item.kind !== 'call' || !runIds.includes(String(payload?.runId))) continue;
    let detail = record(payload?.receipt ?? payload?.detail);
    if (!detail && typeof payload?.detail === 'string') {
      try {
        detail = record(JSON.parse(payload.detail));
      } catch {
        // Old or incomplete receipts need not contain usage.
      }
    }
    if (payload?.kind !== 'model' && detail?.kind !== 'model' && payload?.tool !== 'model.generate')
      continue;
    if (typeof payload?.modelName === 'string' && payload.modelName.trim())
      modelName = payload.modelName;
    const usage = record(detail?.usage);
    const input = usage?.promptTokens;
    const output = usage?.completionTokens;
    const cached = usage?.cacheReadTokens;
    if (
      typeof input === 'number' &&
      Number.isFinite(input) &&
      input >= 0 &&
      typeof cached === 'number' &&
      Number.isFinite(cached) &&
      cached >= 0 &&
      cached <= input
    )
      cacheReadTokens = (cacheReadTokens ?? 0) + cached;
    else cacheUsageComplete = false;
    if (typeof input === 'number' && Number.isFinite(input) && input >= 0)
      inputTokens = (inputTokens ?? 0) + input;
    if (typeof output === 'number' && Number.isFinite(output) && output >= 0)
      outputTokens = (outputTokens ?? 0) + output;
  }
  return {
    modelName,
    inputTokens,
    outputTokens,
    cacheReadTokens: cacheUsageComplete ? cacheReadTokens : undefined
  };
}

export function TurnTokenUsage({
  inputTokens,
  outputTokens,
  cacheReadTokens
}: {
  inputTokens?: number;
  outputTokens?: number;
  cacheReadTokens?: number;
}) {
  const input = inputTokens?.toLocaleString('en-US') ?? '—';
  const output = outputTokens?.toLocaleString('en-US') ?? '—';
  const cacheHitRate =
    inputTokens !== undefined &&
    Number.isFinite(inputTokens) &&
    inputTokens > 0 &&
    cacheReadTokens !== undefined &&
    Number.isFinite(cacheReadTokens) &&
    cacheReadTokens >= 0 &&
    cacheReadTokens <= inputTokens
      ? `${((cacheReadTokens / inputTokens) * 100).toLocaleString('en-US', { maximumFractionDigits: 1 })}%`
      : '—';
  const cacheTitle =
    cacheHitRate === '—'
      ? '缓存命中率暂无数据：本轮缓存用量未完整上报或输入 tokens 为 0'
      : `缓存读取 ${cacheReadTokens!.toLocaleString('en-US')} / 输入 ${input} tokens；不含缓存写入`;
  return (
    <span className="sess-live-tokens">
      <span aria-label={`输入 ${input} tokens`} title={`输入 ${input} tokens`}>
        ↑ {input}
      </span>
      <span aria-label={`输出 ${output} tokens`} title={`输出 ${output} tokens`}>
        ↓ {output}
      </span>
      <span>tokens</span>
      <span
        className="sess-cache-hit-rate"
        aria-label={`缓存命中率 ${cacheHitRate}`}
        title={cacheTitle}
      >
        缓存命中率 {cacheHitRate}
      </span>
    </span>
  );
}

/** The single runtime indicator of a running turn, kept at its bottom. */
export function TurnLiveStatus({
  live,
  startedAt,
  runIds,
  state,
  items
}: {
  live: LiveActivity;
  startedAt?: number;
  runIds?: readonly string[];
  state: SessionViewState;
  items: readonly SessionItemView[];
}): JSX.Element {
  const [mountedAt] = useState(() => Date.now());
  const now = useNow(1000);
  // A reply that stopped growing has moved on, usually to a tool call whose
  // arguments are not streamed; do not keep claiming it is replying.
  const progress =
    live.kind === 'reply' ? `${live.itemId}:${previewText(state, live.itemId).length}` : live.kind;
  const [changedAt, setChangedAt] = useState(() => Date.now());
  useEffect(() => setChangedAt(Date.now()), [progress]);
  const stalled = live.kind === 'reply' && now - changedAt >= REPLY_STALL_MS;
  const { label } = stalled ? { label: '正在准备下一步' } : liveLabel(live);
  const { modelName, inputTokens, outputTokens, cacheReadTokens } = turnRuntimeInfo(
    items,
    runIds ?? (state.session?.mainRunId ? [state.session.mainRunId] : [])
  );
  return (
    <div className="sess-live" data-kind={live.kind}>
      <span className="sess-live-dot" aria-hidden />
      <span role="status" className="sess-live-text">
        <span className="sess-live-label">{label}</span>
      </span>
      <span className="sess-live-elapsed">
        {elapsedLabel(now - Math.min(startedAt ?? mountedAt, now))}
      </span>
      <span className="sess-live-model">{modelName ?? '—'}</span>
      <TurnTokenUsage
        inputTokens={inputTokens}
        outputTokens={outputTokens}
        cacheReadTokens={cacheReadTokens}
      />
    </div>
  );
}
