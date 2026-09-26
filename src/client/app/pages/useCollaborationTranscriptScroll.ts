import { useCallback, useLayoutEffect, useRef, useState } from 'react';
import type { CollaborationRunView } from '@tlaic/shared/api';
import { collectCollaborationSideItems } from './collaborationSideItems';

/** Track visible prose and inline execution progress without following when reading history. */
export function collaborationTranscriptRevision(run?: CollaborationRunView) {
  if (!run) return '';
  return JSON.stringify({
    runId: run.runId,
    status: run.status,
    presentation: run.presentation,
    eventWait: run.eventWaits?.at(-1),
    result: run.result,
    failure: run.failure,
    retry: run.retry,
    planningOutputDeltas: run.planningOutputDeltas?.filter((delta) => delta.kind !== 'answer'),
    preparationStages: run.preparationStages,
    activities: run.activities?.map((activity) => ({
      id: activity.activityId,
      kind: activity.kind,
      status: activity.status,
      subject: activity.subject,
      operation: activity.operation,
      output: activity.output,
      process: activity.process,
      startedAt: activity.startedAt,
      completedAt: activity.completedAt
    })),
    userInputs: run.userInputs,
    approvalRequest: run.approvalRequest,
    inputRequests: run.inputRequests,
    inputResults: run.inputResults,
    inputHistory: run.inputHistory,
    approvalHistory: run.approvalHistory,
    attachments: run.attachments,
    documents: collectCollaborationSideItems({ runs: [run] })
      .references.filter((item) => item.officeDocumentId && item.officeDocumentVersion)
      .map((item) => ({ id: item.id, title: item.title, version: item.officeDocumentVersion })),
    steps: run.steps.map((step) => ({
      id: step.id,
      status: step.status,
      output: step.output,
      outputDeltas: step.outputDeltas,
      agentLoop: step.agentLoop
    }))
  });
}

export function useCollaborationTranscriptScroll({
  collaborationId,
  historyKey,
  revision,
  hidden
}: {
  collaborationId?: string;
  historyKey?: string;
  revision: string;
  hidden: boolean;
}) {
  const viewportRef = useRef<HTMLDivElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  const reading = useRef({
    collaborationId,
    historyKey,
    revision,
    following: true,
    locating: false,
    top: 0,
    height: 0,
    pendingHistoryAdjustment: false,
    hidden
  });
  const [hasNewProgress, setHasNewProgress] = useState(false);
  const progressVisible = useRef(false);
  const updateProgress = useCallback((visible: boolean) => {
    if (progressVisible.current === visible) return;
    progressVisible.current = visible;
    setHasNewProgress(visible);
  }, []);
  const anchor = useRef<{ element: Element; offset: number } | null>(null);
  const captureAnchor = useCallback(() => {
    const node = viewportRef.current;
    if (!node) return;
    const bounds = node.getBoundingClientRect();
    const element = [...node.querySelectorAll('[data-surface="message"]')].find((item) => {
      const box = item.getBoundingClientRect();
      return box.bottom > bounds.top && box.top < bounds.bottom;
    });
    anchor.current = element
      ? { element, offset: element.getBoundingClientRect().top - bounds.top }
      : null;
    reading.current.height = node.scrollHeight;
  }, []);

  const jumpToLatest = useCallback(() => {
    const node = viewportRef.current;
    reading.current.following = true;
    reading.current.locating = false;
    reading.current.pendingHistoryAdjustment = false;
    anchor.current = null;
    if (node && !reading.current.hidden) {
      node.scrollTop = node.scrollHeight;
      reading.current.top = node.scrollTop;
    }
    updateProgress(false);
  }, [updateProgress]);

  const pauseFollowing = useCallback(() => {
    reading.current.following = false;
    reading.current.locating = true;
    captureAnchor();
  }, [captureAnchor]);

  const onScroll = useCallback(() => {
    const node = viewportRef.current;
    // display:none temporarily reports zero geometry while a compact detail view is open.
    if (!node || reading.current.hidden || !node.clientHeight) return;
    reading.current.top = node.scrollTop;
    captureAnchor();
    const distance = node.scrollHeight - node.clientHeight - node.scrollTop;
    // The first frames of a smooth history jump are still near the bottom.
    // They must not re-enable following and let streaming cancel that jump.
    if (reading.current.locating) {
      if (distance > 56) reading.current.locating = false;
      return;
    }
    reading.current.following = distance <= 56;
    if (reading.current.following) updateProgress(false);
  }, [captureAnchor, updateProgress]);

  useLayoutEffect(() => {
    const state = reading.current;
    const changedCollaboration = state.collaborationId !== collaborationId;
    const changedRevision = state.revision !== revision;
    const prependedHistory = state.historyKey !== historyKey && Boolean(state.historyKey);
    const wasHidden = state.hidden;
    Object.assign(state, { collaborationId, historyKey, revision, hidden });
    if (changedCollaboration) {
      state.following = true;
      state.locating = false;
      state.top = 0;
      anchor.current = null;
      state.pendingHistoryAdjustment = false;
      updateProgress(false);
    } else if (changedRevision && !state.following) {
      updateProgress(true);
    }
    if (!changedCollaboration && prependedHistory && !state.following) {
      state.pendingHistoryAdjustment = true;
    }
    const node = viewportRef.current;
    if (!node || hidden) return;
    if (wasHidden && !state.following) node.scrollTop = state.top;
    if (state.pendingHistoryAdjustment && !state.following) {
      const saved = anchor.current;
      node.scrollTop += saved?.element.isConnected
        ? saved.element.getBoundingClientRect().top -
          node.getBoundingClientRect().top -
          saved.offset
        : node.scrollHeight - state.height;
      state.top = node.scrollTop;
      state.pendingHistoryAdjustment = false;
      captureAnchor();
    }
    if (state.following) jumpToLatest();
  }, [collaborationId, historyKey, revision, hidden, jumpToLatest, captureAnchor, updateProgress]);

  useLayoutEffect(() => {
    const viewport = viewportRef.current;
    const content = contentRef.current;
    if (!viewport || !content) return;
    // A disclosure expands synchronously before ResizeObserver runs. Preserve
    // the reader's position before its native click (including keyboard activation).
    const onDisclosureClick = (event: MouseEvent) => {
      if (event.target instanceof Element && event.target.closest('summary')) pauseFollowing();
    };
    content.addEventListener('click', onDisclosureClick, true);
    const followLatestContent = () => {
      if (reading.current.following && !reading.current.hidden && viewport.clientHeight) {
        jumpToLatest();
      }
    };
    // Safari can coalesce or omit ResizeObserver delivery while React updates a
    // streaming text node in place. Observe the text mutation itself so every
    // typewriter batch keeps a reader at the latest output.
    const mutationObserver =
      typeof MutationObserver === 'undefined'
        ? undefined
        : new MutationObserver(followLatestContent);
    mutationObserver?.observe(content, {
      childList: true,
      characterData: true,
      subtree: true
    });
    const observer =
      typeof ResizeObserver === 'undefined'
        ? undefined
        : new ResizeObserver(() => {
            if (reading.current.following && !reading.current.hidden && viewport.clientHeight) {
              jumpToLatest();
            } else if (!reading.current.hidden && viewport.clientHeight) {
              // Parallel authors may grow above the paragraph being read.
              const saved = anchor.current;
              if (saved?.element.isConnected) {
                viewport.scrollTop +=
                  saved.element.getBoundingClientRect().top -
                  viewport.getBoundingClientRect().top -
                  saved.offset;
                reading.current.top = viewport.scrollTop;
              }
            }
          });
    // Late images and changes in line wrapping arrive after the data render.
    observer?.observe(content);
    observer?.observe(viewport);
    return () => {
      content.removeEventListener('click', onDisclosureClick, true);
      mutationObserver?.disconnect();
      observer?.disconnect();
    };
  }, [collaborationId, jumpToLatest, pauseFollowing]);

  return { viewportRef, contentRef, hasNewProgress, onScroll, pauseFollowing, jumpToLatest };
}
