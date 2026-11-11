/**
 * 统一 Session — SessionViewStore: one pure reducer over the session facts
 * (US10; contract §12 / UX §9).
 *
 * The authoritative page (GET /api/v1/sessions/:id + /items) is what the view
 * loads from; the SSE envelope tail extends it. Facts and previews are
 * explicitly separated: durable events fold semantic items in place (shallow
 * payload merge, event wins — the same rule the server projection applies),
 * while preview frames are droppable deltas that a committed item always
 * corrects. Cursors are opaque — the store never interprets seq gaps
 * (ACL filtering makes them non-contiguous by design); a resync notice means
 * refetch, never guess. UI state (draft, focus, expanded ids, scroll anchor,
 * selected artifact version) lives in the components, not here.
 */

import type {
  SessionDetail,
  SessionEventsPageView,
  SessionInputView,
  SessionItemView,
  SessionStreamEnvelope,
  SessionView
} from './types';

export type SessionConnectionState = 'connecting' | 'live' | 'offline' | 'revoked';

/** Droppable streaming buffer for one item; committed items correct it. */
export interface SessionPreviewState {
  runId?: string;
  anchorItemId?: string;
  supersededEpochs?: string[];
  streamEpoch: string;
  attemptId: string;
  chunks: Record<number, string>;
  chunkKinds?: Record<number, 'text' | 'reasoning' | 'tool'>;
  /** A tool call whose arguments are still being written, with its name. */
  tool?: { name?: string | undefined };
}

export interface SessionViewState {
  status: 'idle' | 'loading' | 'ready' | 'error';
  error?: string | undefined;
  session: SessionView | null;
  /** Original cancellation facts only; no title, messages or resource metadata. */
  control: { sessionId: string; controlRevision: number; canStop: boolean } | null;
  role: string | null;
  /** Server-admitted inputs (queue/steer/advance) — admission facts only. */
  inputs: SessionInputView[];
  liveRun: unknown;
  eventHead: number;
  /** Semantic timeline keyed by itemId; order is first-seen. */
  items: Record<string, SessionItemView>;
  itemOrder: string[];
  /** An event named an item the store has not folded — refetch items. */
  itemsBehind: boolean;
  previews: Record<string, SessionPreviewState>;
  /** Opaque, audience/policy-bound cursor of the last applied events page. */
  cursor?: string;
  policyRevision: number;
  connection: SessionConnectionState;
  needsResync: boolean;
  resyncReason?: string | undefined;
}

export const initialSessionViewState: SessionViewState = {
  status: 'idle',
  session: null,
  control: null,
  role: null,
  inputs: [],
  liveRun: null,
  eventHead: 0,
  items: {},
  itemOrder: [],
  itemsBehind: false,
  previews: {},
  policyRevision: 0,
  connection: 'connecting',
  needsResync: false
};

export type SessionViewAction =
  | { type: 'reset' }
  | { type: 'loadStarted' }
  | { type: 'loadFailed'; message: string }
  | {
      type: 'detailLoaded';
      detail: SessionDetail;
      items: SessionItemView[];
      accessRestored?: boolean;
    }
  | { type: 'controlReceipt'; sessionId: string; controlRevision: number }
  | { type: 'eventsPage'; page: SessionEventsPageView }
  | { type: 'envelope'; envelope: SessionStreamEnvelope }
  | { type: 'itemsLoaded'; items: SessionItemView[] }
  | { type: 'olderItemsLoaded'; items: SessionItemView[] }
  | { type: 'connection'; value: SessionConnectionState }
  | { type: 'resynced' };

function foldItems(
  state: SessionViewState,
  items: SessionItemView[]
): Pick<SessionViewState, 'items' | 'itemOrder' | 'previews' | 'itemsBehind'> {
  const nextItems = { ...state.items };
  const order = [...state.itemOrder];
  for (const item of items) {
    const known = nextItems[item.itemId];
    if (!known) {
      nextItems[item.itemId] = item;
      order.push(item.itemId);
    } else if (item.revision >= known.revision) {
      nextItems[item.itemId] = item;
    }
  }
  // A committed item revision always wins over its preview buffer.
  const previews = { ...state.previews };
  for (const item of items) delete previews[item.itemId];
  return { items: nextItems, itemOrder: order, previews, itemsBehind: false };
}

export function isSessionFactEvent(type: string): boolean {
  return type === 'session.renamed' || /^(control\.|run\.|input\.|member\.)/.test(type);
}

/**
 * Fold one durable event into the state. Item-carrying events merge their
 * payload over the item (shallow, event wins — the server fold's rule) and
 * bump the revision; unknown itemIds never fabricate state, they only mark
 * the items page behind. Dedup lives in the opaque cursor chain — the server
 * never re-delivers a cursor's own events, and a resync notice replaces
 * replayed history instead of guessing.
 */
function foldEvent(
  state: SessionViewState,
  event: { type: string; seq?: string; itemId?: string; itemRevision?: number; payload: unknown }
): Partial<SessionViewState> {
  // A rename carries its own result; no detail reload needed.
  if (event.type === 'session.renamed') {
    const renamed = event.payload as { title?: unknown; revision?: unknown } | null;
    return state.session &&
      typeof renamed?.title === 'string' &&
      typeof renamed.revision === 'number' &&
      renamed.revision >= state.session.revision
      ? { session: { ...state.session, title: renamed.title, revision: renamed.revision } }
      : {};
  }
  // Session facts (live run, input queue, control) live on the detail page.
  const sessionFact = isSessionFactEvent(event.type);
  if (!event.itemId) return sessionFact ? { needsResync: true } : {};
  const known = state.items[event.itemId];
  if (known && event.seq !== undefined && Number(event.seq) <= Number(known.throughCursor))
    // Item hydration does not refresh liveRun, inputs or session controls.
    return sessionFact ? { needsResync: true } : {};
  // Event payloads are references, not hydrated message bodies or surfaces.
  // Keep the visible content until the authorized item snapshot catches up.
  return sessionFact ? { itemsBehind: true, needsResync: true } : { itemsBehind: true };
}

export function sessionViewReducer(
  state: SessionViewState,
  action: SessionViewAction
): SessionViewState {
  // Only a fresh, authorized snapshot may reopen protected state. Late stream
  // frames and network status changes cannot undo an access denial.
  if (
    state.connection === 'revoked' &&
    !['reset', 'loadStarted', 'loadFailed', 'controlReceipt'].includes(action.type) &&
    !(action.type === 'detailLoaded' && action.accessRestored)
  )
    return state;
  switch (action.type) {
    case 'reset':
      return { ...initialSessionViewState };
    case 'loadStarted':
      return { ...state, status: state.session ? 'ready' : 'loading', error: undefined };
    case 'loadFailed':
      return {
        ...state,
        status: 'error',
        error: action.message,
        connection: state.connection === 'revoked' ? 'revoked' : 'offline'
      };
    case 'controlReceipt':
      return state.control?.sessionId === action.sessionId
        ? {
            ...state,
            control: {
              ...state.control,
              controlRevision: Math.max(state.control.controlRevision, action.controlRevision)
            }
          }
        : state;
    case 'detailLoaded': {
      const { detail, items } = action;
      // A title event may arrive after the detail read and before its item
      // hydration finishes. The session revision, not the item watermark,
      // decides whether that title is newer. Never carry it across a policy change.
      const session =
        state.session?.id === detail.session.id &&
        state.session.policyRevision === detail.session.policyRevision &&
        state.session.revision > detail.session.revision
          ? { ...detail.session, title: state.session.title, revision: state.session.revision }
          : detail.session;
      return {
        ...initialSessionViewState,
        status: 'ready',
        session,
        control: {
          sessionId: session.id,
          controlRevision: session.controlRevision,
          canStop:
            session.lifecycle === 'open' &&
            ['owner', 'editor'].includes(detail.role) &&
            (!session.remoteAccess || session.remoteAccess.actions.includes('control.stop'))
        },
        role: detail.role,
        inputs: detail.inputs,
        liveRun: detail.liveRun,
        eventHead:
          state.session?.id === detail.session.id
            ? Math.max(state.eventHead, detail.eventHead)
            : detail.eventHead,
        ...foldItems(
          state.session?.id === detail.session.id &&
            state.session.policyRevision === detail.session.policyRevision
            ? state
            : initialSessionViewState,
          items
        ),
        previews:
          state.session?.id === detail.session.id &&
          state.session.policyRevision === detail.session.policyRevision
            ? Object.fromEntries(
                Object.entries(state.previews).filter(
                  ([id]) => !items.some((item) => item.itemId === id)
                )
              )
            : {},
        policyRevision: detail.session.policyRevision,
        connection: 'live',
        needsResync: state.session?.id === detail.session.id && state.eventHead > detail.eventHead,
        itemsBehind: state.session?.id === detail.session.id && state.eventHead > detail.eventHead,
        resyncReason: undefined
      };
    }
    case 'eventsPage': {
      const page = action.page;
      let next: SessionViewState = { ...state, cursor: page.cursor };
      if (page.resyncRequired) {
        next = { ...next, needsResync: true, resyncReason: 'cursor_expired' };
      }
      if (page.policyRevision !== state.policyRevision) {
        next = { ...next, policyRevision: page.policyRevision };
      }
      for (const event of page.events) {
        next = {
          ...next,
          ...foldEvent(next, event),
          eventHead: Math.max(next.eventHead, Number(event.seq) || 0)
        };
      }
      return next;
    }
    case 'envelope':
      return applyEnvelope(state, action.envelope);
    case 'olderItemsLoaded': {
      const folded = foldItems(state, action.items);
      return {
        ...state,
        ...folded,
        itemsBehind: state.itemsBehind,
        itemOrder: [
          ...action.items.map((item) => item.itemId).filter((id) => !state.items[id]),
          ...state.itemOrder
        ]
      };
    }
    case 'itemsLoaded':
      // Folds a refetched items page without disturbing session facts.
      return { ...state, ...foldItems(state, action.items) };
    case 'connection':
      return action.value === 'revoked'
        ? {
            ...initialSessionViewState,
            status: 'error',
            error: state.error,
            control: state.control,
            connection: 'revoked'
          }
        : { ...state, connection: action.value };
    case 'resynced':
      return { ...state, needsResync: false, resyncReason: undefined };
    default:
      return state;
  }
}

function applyEnvelope(state: SessionViewState, envelope: SessionStreamEnvelope): SessionViewState {
  switch (envelope.kind) {
    case 'heartbeat':
      return state.connection === 'revoked' ? state : { ...state, connection: 'live' };
    case 'preview_reset':
      return { ...state, previews: {} };
    case 'resync_required':
      return {
        ...state,
        needsResync: true,
        resyncReason: envelope.reason,
        policyRevision: envelope.policyRevision
      };
    case 'preview': {
      const frame = envelope.frame;
      if (state.session && frame.sessionId !== state.session.id) return state;
      // The committed reply or the recorded tool call has replaced its preview.
      if (state.items[frame.itemId]) return state;
      const current = state.previews[frame.itemId];
      if (current?.supersededEpochs?.includes(frame.streamEpoch)) return state;
      // A frame from an old epoch never appends after a final item; a new
      // epoch resets the buffer (dedup by chunkIndex within the epoch).
      const chunks =
        current && current.streamEpoch === frame.streamEpoch ? { ...current.chunks } : {};
      if (chunks[frame.chunkIndex] !== undefined) return state;
      chunks[frame.chunkIndex] = frame.delta;
      const chunkKinds =
        current?.streamEpoch === frame.streamEpoch ? { ...current.chunkKinds } : {};
      chunkKinds[frame.chunkIndex] = frame.contentKind ?? 'text';
      return {
        ...state,
        previews: {
          ...state.previews,
          [frame.itemId]: {
            runId: frame.runId,
            ...(frame.anchorItemId ? { anchorItemId: frame.anchorItemId } : {}),
            supersededEpochs:
              current && current.streamEpoch !== frame.streamEpoch
                ? [...(current.supersededEpochs ?? []), current.streamEpoch].slice(-16)
                : (current?.supersededEpochs ?? []),
            streamEpoch: frame.streamEpoch,
            attemptId: frame.attemptId,
            chunks,
            chunkKinds,
            ...(frame.contentKind === 'tool' || current?.tool
              ? { tool: { name: frame.toolName ?? current?.tool?.name } }
              : {})
          }
        }
      };
    }
    case 'events': {
      const page = envelope.page;
      let next = sessionViewReducer(state, { type: 'eventsPage', page });
      if (next.connection !== 'live') next = { ...next, connection: 'live' };
      return next;
    }
    default:
      return state;
  }
}

// ---- Derived selectors -----------------------------------------------------------

/** Assembled preview text for one item (chunks in index order). */
export function previewText(
  state: SessionViewState,
  itemId: string,
  kind: 'text' | 'reasoning' | 'tool' = 'text'
): string {
  const preview = state.previews[itemId];
  if (!preview) return '';
  let text = '';
  for (let index = 0; preview.chunks[index] !== undefined; index++) {
    if ((preview.chunkKinds?.[index] ?? 'text') === kind) text += preview.chunks[index];
  }
  return text;
}

/** A preview never proves completion. Only its actual call receipt can end
 * the activity indicator while the committed message snapshot catches up. */
export function previewPhase(
  state: SessionViewState,
  itemId: string
): 'streaming' | 'confirming' | 'interrupted' | 'uncertain' | 'offline' | 'recovering' {
  const anchorId = state.previews[itemId]?.anchorItemId;
  const payload = anchorId ? (state.items[anchorId]?.payload as { status?: string } | null) : null;
  if (payload?.status === 'external-unknown' || payload?.status === 'unknown') return 'uncertain';
  if (['failed', 'cancelled', 'canceled', 'rejected', 'refused'].includes(payload?.status ?? ''))
    return 'interrupted';
  if (['succeeded', 'completed'].includes(payload?.status ?? '')) return 'confirming';
  const chunks = state.previews[itemId]?.chunks;
  if (chunks && Object.keys(chunks).some((_, index) => chunks[index] === undefined))
    return 'recovering';
  return state.connection === 'live' ? 'streaming' : 'offline';
}

// Graph result envelopes may repeat a committed model answer. Only unwrap
// the exact single-answer shape for comparison; preserve all other results.
export function settlementAnswer(payload: unknown): string {
  const text = String((payload as { text?: unknown } | null)?.text ?? '').trim();
  if ((payload as { lastEventType?: unknown } | null)?.lastEventType !== 'run.settled') return text;
  try {
    const result = JSON.parse(text);
    if (result && Object.keys(result).length === 1 && typeof result.answer === 'string')
      return result.answer.trim();
  } catch {
    /* Plain text settlement. */
  }
  return text;
}

export function orderedItems(
  state: Pick<SessionViewState, 'items' | 'itemOrder' | 'inputs'>
): SessionItemView[] {
  const modelReplies = new Map<string, Set<string>>();
  for (const item of Object.values(state.items)) {
    const payload = item.payload as {
      callId?: unknown;
      runId?: unknown;
      text?: unknown;
      externalActivity?: unknown;
    } | null;
    if (
      item.kind !== 'agent_message' ||
      (typeof payload?.callId !== 'string' && !payload?.externalActivity) ||
      typeof payload?.runId !== 'string' ||
      typeof payload.text !== 'string' ||
      !payload.text.trim()
    )
      continue;
    const replies = modelReplies.get(payload.runId) ?? new Set<string>();
    replies.add(payload.text.trim());
    modelReplies.set(payload.runId, replies);
  }
  return state.itemOrder
    .map((id) => state.items[id])
    .filter((item): item is SessionItemView => Boolean(item))
    .filter(
      (item) =>
        !['companion-greeting', 'question-answer'].includes(
          String((item.payload as { origin?: string } | null)?.origin)
        )
    )
    .filter((item) => {
      const payload = item.payload as {
        runId?: string;
        text?: string;
        summary?: string;
        reasoning?: string;
        status?: string;
      } | null;
      // A successful question-only run has a visible question, not an empty reply.
      // Keep failures, interruptions and any real prose/reasoning intact.
      return !(
        item.kind === 'agent_message' &&
        payload?.runId &&
        payload.status === 'succeeded' &&
        !payload.text?.trim() &&
        !payload.summary?.trim() &&
        !payload.reasoning?.trim() &&
        Object.values(state.items).some(
          (candidate) =>
            candidate.kind === 'question' &&
            (candidate.payload as { askedByRun?: string } | null)?.askedByRun === payload.runId
        )
      );
    })
    .filter((item) => {
      if (item.kind !== 'user_message') return true;
      const payload = item.payload as {
        inputId?: string;
        status?: string;
        disposition?: string;
      } | null;
      const inputId =
        payload?.inputId ?? (item.itemId.startsWith('input:') ? item.itemId.slice(6) : undefined);
      const input = state.inputs.find((entry) => entry.id === inputId);
      const status = input?.status ?? payload?.status;
      return status ? !['queued', 'withdrawn'].includes(status) : payload?.disposition !== 'queued';
    })
    .filter(
      (item) =>
        !(
          item.kind === 'agent_message' &&
          item.itemId.startsWith('run:') &&
          !['failed', 'canceled', 'cancelled'].includes(
            String((item.payload as { status?: unknown } | null)?.status)
          ) &&
          // agent.finish may produce a final answer that never appeared in
          // a model message. Only suppress an actual duplicate, not every
          // terminal answer from a run that also published progress.
          modelReplies
            .get(String((item.payload as { runId?: unknown } | null)?.runId))
            ?.has(settlementAnswer(item.payload))
        )
    )
    .sort((a, b) => {
      const historicalAt = (item: SessionItemView) => {
        const value = item.payload as { historical?: boolean; historicalAt?: string } | null;
        const time = value?.historical && value.historicalAt ? Date.parse(value.historicalAt) : NaN;
        return Number.isFinite(time) ? time : null;
      };
      const first = historicalAt(a);
      const second = historicalAt(b);
      if (first !== null && second !== null) return first - second;
      if (first !== null) return -1;
      if (second !== null) return 1;
      const start = (item: SessionItemView) => {
        const value = (item.payload as { timelineAt?: string } | null)?.timelineAt;
        return value ? Date.parse(value) : NaN;
      };
      const startA = start(a),
        startB = start(b);
      if (Number.isFinite(startA) && Number.isFinite(startB) && startA !== startB)
        return startA - startB;
      const firstSeq = (item: SessionItemView) => {
        const value = (item.payload as { firstSeq?: unknown } | null)?.firstSeq;
        return typeof value === 'string' && /^\d+$/.test(value) ? BigInt(value) : null;
      };
      const aSeq = firstSeq(a),
        bSeq = firstSeq(b);
      return aSeq !== null && bSeq !== null ? (aSeq < bSeq ? -1 : aSeq > bSeq ? 1 : 0) : 0;
    });
}

/** Provisional text sits beside its real dispatch, in the same reading flow.
 * Committed snapshots replace that entry instead of adding a second bubble. */
export function timelineEntries(
  state: SessionViewState
): ({ kind: 'item'; item: SessionItemView } | { kind: 'preview'; itemId: string })[] {
  const seenArtifacts = new Set<string>();
  const entries: ReturnType<typeof timelineEntries> = orderedItems(state)
    .filter((item) => {
      if (item.kind !== 'artifact_version') return true;
      const key = artifactVersionKey(item);
      if (seenArtifacts.has(key)) return false;
      seenArtifacts.add(key);
      return true;
    })
    .map((item) => ({ kind: 'item', item }));
  // Several previews can follow one dispatch (its reply, then each tool call
  // it is writing); they keep their arrival order after the anchor.
  const placed = new Map<string, number>();
  for (const [itemId, preview] of Object.entries(state.previews)) {
    if (state.items[itemId]) continue;
    // A rejected finalization is not a delivered answer. A corrected retry has
    // its own tool/message identity and replaces this provisional attempt.
    const anchor = preview.anchorItemId
      ? (state.items[preview.anchorItemId]?.payload as
          { tool?: string; status?: string } | undefined)
      : undefined;
    if (
      anchor?.tool === 'agent.finish' &&
      ['failed', 'cancelled', 'canceled', 'rejected'].includes(anchor.status ?? '')
    )
      continue;
    if (preview.tool && !toolDraftActive(state, itemId)) continue;
    const anchorIndex = entries.findIndex(
      (entry) => entry.kind === 'item' && entry.item.itemId === preview.anchorItemId
    );
    const entry = { kind: 'preview' as const, itemId };
    if (anchorIndex >= 0) {
      const after = placed.get(preview.anchorItemId!) ?? 0;
      entries.splice(anchorIndex + 1 + after, 0, entry);
      placed.set(preview.anchorItemId!, after + 1);
    } else entries.push(entry);
  }
  return entries;
}

/** A tool call is being written until its own call row exists or the model
 * dispatch that writes it has ended (its tool rows follow from there). */
export function toolDraftActive(state: SessionViewState, itemId: string): boolean {
  const preview = state.previews[itemId];
  if (!preview?.tool || state.items[itemId]) return false;
  if (
    preview.runId &&
    Object.values(state.items).some((item) => {
      const payload = item.payload as {
        runId?: string;
        lastEventType?: string;
        status?: string;
      } | null;
      return (
        payload !== null &&
        payload.runId === preview.runId &&
        payload.lastEventType === 'run.settled' &&
        ['succeeded', 'failed', 'canceled', 'cancelled'].includes(payload.status ?? '')
      );
    })
  )
    return false;
  const anchor = preview.anchorItemId ? state.items[preview.anchorItemId] : undefined;
  const status = String((anchor?.payload as { status?: unknown } | null)?.status ?? '');
  return !['succeeded', 'completed', 'failed', 'cancelled', 'canceled', 'unknown'].includes(
    status.toLowerCase()
  );
}

/** Items of kind question that the fold has not marked answered/resolved. */
export function openQuestions(
  state: Pick<SessionViewState, 'items' | 'itemOrder' | 'inputs'> & {
    session: Pick<SessionView, 'stopEpoch'> | null;
  }
): SessionItemView[] {
  return orderedItems(state).filter((item) => {
    if (item.kind !== 'question') return false;
    const payload = item.payload as {
      answered?: boolean;
      status?: string;
      blocking?: string;
      stopEpoch?: number;
    } | null;
    if (
      payload?.blocking === 'run' &&
      payload.stopEpoch !== undefined &&
      state.session &&
      payload.stopEpoch < state.session.stopEpoch
    )
      return false;
    return !payload?.answered && !['resolved', 'answered'].includes(payload?.status ?? '');
  });
}

/** Durable sends still waiting for execution, including interrupted admission. */
export function hasPendingSessionInput(state: SessionViewState): boolean {
  return state.inputs.some(
    (input) =>
      ['advance', 'queue'].includes(input.kind) &&
      ['accepted', 'attached', 'queued'].includes(input.status)
  );
}

/** Queue rows still waiting to be claimed (撤回 stays possible until claimed). */
export function queuedInputs(state: SessionViewState): SessionInputView[] {
  return state.inputs.filter((input) => ['queued', 'accepted', 'attached'].includes(input.status));
}

/** Queue presentation excludes answer receipts already shown in the timeline.
 * Keep queuedInputs unchanged: these inputs still participate in scheduling,
 * pending state, and controls until the real dispatcher claims them. */
export function inputQueuePresentation(state: SessionViewState): {
  queued: SessionInputView[];
  continuationPending: boolean;
} {
  const answerInputIds = new Set(
    Object.values(state.items).flatMap((item) => {
      const payload = item.payload as { origin?: string; inputId?: string } | null;
      return item.kind === 'user_message' &&
        payload?.origin === 'question-answer' &&
        payload.inputId
        ? [payload.inputId]
        : [];
    })
  );
  const pending = queuedInputs(state);
  const queued = pending.filter(
    (input) => !input.questionContinuation && !answerInputIds.has(input.id)
  );
  return { queued, continuationPending: pending.length > queued.length };
}

/** Steer inputs durably stored but not yet adopted by their run. */
export function pendingSteers(state: SessionViewState): SessionInputView[] {
  return state.inputs.filter((input) => input.kind === 'steer' && input.status === 'accepted');
}

function artifactVersionKey(item: SessionItemView): string {
  const payload = item.payload as { resourceId?: string; versionRef?: string; digest?: string };
  return payload?.resourceId && payload.versionRef && payload.digest
    ? JSON.stringify([payload.resourceId, payload.versionRef, payload.digest])
    : item.itemId;
}

export function artifactItems(state: SessionViewState): SessionItemView[] {
  const versions = new Map<string, SessionItemView>();
  for (const item of orderedItems(state)) {
    if (item.kind !== 'artifact_version') continue;
    // The server has already applied visibility. Several authorized receipts
    // can describe the same immutable bytes, including pre-migration items.
    versions.set(artifactVersionKey(item), item);
  }
  return [...versions.values()];
}

export function surfaceItems(state: SessionViewState): SessionItemView[] {
  return orderedItems(state).filter((item) => item.kind === 'surface');
}
