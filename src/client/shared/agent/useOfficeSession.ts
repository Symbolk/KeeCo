import { App } from '@keeco/components/basic';
import { useCallback, useContext, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { ApiError } from '../api/errors';
import { createClientCorrelationToken } from '../api/idempotency';
import {
  downloadOfficeAttachment,
  fetchOfficeCapabilities,
  invokeOffice,
  listOfficeProposals,
  isSourceDocumentFormat,
  type OfficeCapabilities,
  type OfficeCommand,
  type OfficeDocument,
  type OfficeExportPdfResult,
  type OfficeOperation,
  type OfficePdfExportOptions,
  type OfficeProposalSummary
} from '../api/office';
import { EditorDraftScope, useEditorDraft } from './editorDraftStorage';
import { OfficeSessionContext } from './officeSessionContext';
import { pptTextCommands } from './officeTextEdit';
import { describeExportFailure, type ExportFailureView } from './officeExportFailure';
import type { OfficeRequestPreparer } from './officeRequestPreparation';

export interface OfficeSource {
  attachmentId?: string;
  documentId?: string;
  name: string;
}
type Pending = { operation: OfficeOperation; input: Record<string, unknown>; key: string };
type Draft = { staged: Record<string, OfficeCommand[]>; values: Record<string, string> };

export type OfficeRecoveryDraft = {
  recoveryOrigins?: string[];
  snapshotPending?: Pending;
  draftSequence?: number;
  baseline: OfficeDocument;
  draft: Draft;
  pending?: Pending;
  acknowledged?: OfficeDocument;
  inFlight: Draft;
  sourceBaseline?: { version: number; digest: string };
  sourceRebasePending: boolean;
  sourceWindow?: OfficeDocument;
};

function canStageDuringSave(
  format: OfficeDocument['format'] | undefined,
  key: string,
  commands: OfficeCommand[],
  partialSource: boolean
): boolean {
  const types = (allowed: string[]) => commands.every((command) => allowed.includes(command.type));
  if (format === 'docx') {
    if (key.startsWith('block:')) return types(['setTextBody']);
    if (key.startsWith('format:')) return types(['setParagraphStyle']);
    if (key.startsWith('run:')) return types(['setRunStyle']);
  }
  if (format === 'xlsx') {
    if (key.startsWith('cell:')) return types(['setTableCell', 'setCellFormula']);
    if (key.startsWith('cell-format:')) return types(['setCellStyle']);
    if (key.startsWith('range-format:')) return types(['setRangeStyle']);
    if (key.startsWith('paste:')) return types(['setRangeValues']);
  }
  if (isSourceDocumentFormat(format) && key.startsWith('source-window') && !partialSource)
    return types(['patchSourceRange']);
  return false;
}

function cellValueCommand(key: string, value: string): OfficeCommand {
  const [, sheetId, cell] = key.split(':');
  if (value.startsWith('='))
    return { type: 'setCellFormula', sheetId, cell, formula: value.slice(1) };
  return {
    type: 'setTableCell',
    sheetId,
    cell,
    ...(/^-?(?:0|[1-9]\d*)(?:\.\d+)?$/.test(value) && value.length < 16
      ? { number: Number(value) }
      : { value })
  };
}

async function acknowledgedDraftView(
  latest: OfficeDocument,
  receipt: OfficeDocument,
  laterDraft: Draft
): Promise<{ view: OfficeDocument; conflict: boolean }> {
  if (
    latest.documentId !== receipt.documentId ||
    latest.version < receipt.version ||
    (latest.version === receipt.version && latest.digest !== receipt.digest)
  )
    throw new Error('保存版本尚未载入或核验失败，后续草稿已保留。');
  const conflict =
    latest.version > receipt.version &&
    Object.values(laterDraft.staged).some((commands) => commands.length);
  if (!conflict) return { view: latest, conflict: false };
  // Preserve the confirmed baseline for typing made while that save was in
  // flight. A newer remote revision is a conflict, not an implicit rebase.
  const view = await invokeOffice('inspect', {
    documentId: receipt.documentId,
    targetVersion: receipt.version
  });
  if (
    view.documentId !== receipt.documentId ||
    view.version !== receipt.version ||
    view.digest !== receipt.digest
  )
    throw new Error('保存版本核验失败，后续草稿已保留。');
  return { view, conflict: true };
}

/** Shared human/agent edit session. Only the native plugin commits bytes;
 * drafts stay attached to the inspected baseline until explicitly saved. */
export function useOfficeSessionController(
  source: OfficeSource,
  options: { enabled?: boolean; legacyScope?: string } = {}
) {
  const enabled = options.enabled !== false;
  const { modal } = App.useApp();
  const { store, error: recoveryError } = useEditorDraft<OfficeRecoveryDraft>();
  const { store: legacyStore } = useEditorDraft<OfficeRecoveryDraft>(options.legacyScope);
  const recoveryOrigins = useRef<string[]>([]);
  const [recovered, setRecovered] = useState(false);
  const [autoSave, setAutoSave] = useState(true);
  const recoveryReady = useRef(false);
  const recoveryOwner = useRef(store);
  const recoverySourceWindow = useRef<OfficeDocument | undefined>(undefined);
  const [document, setDocument] = useState<OfficeDocument>();
  const [staged, setStaged] = useState<Record<string, OfficeCommand[]>>({});
  const [values, setValues] = useState<Record<string, string>>({});
  const draft = useRef<Draft>({ staged: {}, values: {} });
  const draftSequence = useRef(0);
  const draftPast = useRef<Draft[]>([]);
  const draftFuture = useRef<Draft[]>([]);
  const [operations, setOperations] = useState<NonNullable<OfficeDocument['operation']>[]>([]);
  const [operationsVersion, setOperationsVersion] = useState<number>();
  const [operationsError, setOperationsError] = useState('');
  draft.current = { staged, values };
  const [proposals, setProposals] = useState<OfficeProposalSummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [conflict, setConflict] = useState(false);
  const [uncertain, setUncertain] = useState(false);
  const [awaitingRefresh, setAwaitingRefresh] = useState(false);
  const [sourceRebasePending, setSourceRebasePending] = useState(false);
  const [retry, setRetry] = useState(0);
  // Last export receipt's PDF degradation report (batch 32: font substitution
  // picker). Sticky until the next export or an explicit dismiss.
  const [exportNotice, setExportNotice] = useState<{
    at: number;
    name: string;
    pdf?: OfficeExportPdfResult;
  } | null>(null);
  // Last export failure with its diagnosable view (E-05). Export is
  // read-only, so the source document is never affected; the notice carries
  // what died and whether the same request can ever succeed. D-05: the failed
  // export's options ride along so a retry replays the same selection instead
  // of silently falling back to a full export.
  const [exportFailure, setExportFailure] = useState<{
    at: number;
    targetFormat?: string;
    options?: OfficePdfExportOptions;
    attachmentId?: string;
    name?: string;
    view: ExportFailureView;
  } | null>(null);
  const [capabilities, setCapabilities] = useState<OfficeCapabilities>();
  const current = useRef(document);
  const dirty =
    !awaitingRefresh &&
    (sourceRebasePending || Object.values(staged).some((commands) => commands.length > 0));
  const dirtyRef = useRef(dirty);
  const pending = useRef<Pending | undefined>(undefined);
  const snapshotPending = useRef<Pending | undefined>(undefined);
  const stagedSourceBaseline = useRef<{ version: number; digest: string } | undefined>(undefined);
  const acknowledged = useRef<OfficeDocument | undefined>(undefined);
  const requestLock = useRef(false);
  const historyRequestLock = useRef(false);
  const activeOperation = useRef<OfficeOperation | undefined>(undefined);
  const inFlightEdits = useRef<Draft>({ staged: {}, values: {} });
  const sourceRebasePendingRef = useRef(false);
  const mounted = useRef(true);
  const generation = useRef(0);
  const openIdentity = useRef({ id: '', key: '' });
  current.current = document;
  dirtyRef.current = dirty;

  const persistDraft = useCallback(() => {
    const baseline = current.current;
    if (!recoveryReady.current || recoveryOwner.current !== store || !baseline) return false;
    const hasDraft = Object.values(draft.current.staged).some((commands) => commands.length);
    return store.write(
      `office:${baseline.documentId}`,
      hasDraft ||
        pending.current ||
        acknowledged.current ||
        snapshotPending.current ||
        recoveryOrigins.current.length
        ? {
            recoveryOrigins: recoveryOrigins.current,
            baseline,
            draftSequence: draftSequence.current,
            draft: draft.current,
            pending: pending.current,
            snapshotPending: snapshotPending.current,
            acknowledged: acknowledged.current,
            inFlight: inFlightEdits.current,
            sourceBaseline: stagedSourceBaseline.current,
            sourceRebasePending: sourceRebasePendingRef.current,
            sourceWindow: recoverySourceWindow.current
          }
        : undefined
    );
  }, [store]);
  useEffect(() => {
    persistDraft();
  }, [persistDraft, document, staged, values, busy, uncertain, awaitingRefresh]);
  useEffect(() => {
    const flush = () => {
      persistDraft();
    };
    window.addEventListener('pagehide', flush);
    window.addEventListener('beforeunload', flush);
    return () => {
      window.removeEventListener('pagehide', flush);
      window.removeEventListener('beforeunload', flush);
    };
  }, [persistDraft]);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  useEffect(() => {
    const onBeforeUnload = (event: BeforeUnloadEvent) => {
      if (dirtyRef.current || pending.current) {
        event.preventDefault();
        event.returnValue = '';
      }
    };
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => window.removeEventListener('beforeunload', onBeforeUnload);
  }, []);

  // Theme palettes, layouts and technique guides come from the native plugin's
  // capabilities view; a failed read only costs the enriched pickers.
  useEffect(() => {
    if (!enabled) return;
    let active = true;
    void fetchOfficeCapabilities()
      .then((view) => {
        if (active) setCapabilities(view);
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, [enabled]);

  const accept = useCallback(
    (view: OfficeDocument, resumed: Draft = { staged: {}, values: {} }) => {
      setRecovered(false);
      const previous = current.current;
      current.current = view;
      dirtyRef.current = Object.values(resumed.staged).some((commands) => commands.length > 0);
      setDocument(view);
      setOperations([]);
      setOperationsVersion(undefined);
      setOperationsError('');
      setStaged(resumed.staged);
      setValues(resumed.values);
      draft.current = resumed;
      draftPast.current = [];
      draftFuture.current = [];
      setError('');
      setConflict(false);
      setUncertain(false);
      setAwaitingRefresh(false);
      const rebaseSource =
        isSourceDocumentFormat(view.format) &&
        Object.entries(resumed.staged).some(
          ([key, commands]) => key.startsWith('source-window') && commands.length
        ) &&
        (previous?.version !== view.version || previous?.digest !== view.digest);
      dirtyRef.current ||= rebaseSource;
      sourceRebasePendingRef.current = rebaseSource;
      setSourceRebasePending(rebaseSource);
      acknowledged.current = undefined;
      stagedSourceBaseline.current = undefined;
      recoverySourceWindow.current = undefined;
      persistDraft();
      if (previous?.documentId !== view.documentId || previous?.version !== view.version)
        window.dispatchEvent(
          new CustomEvent('office-document-updated', {
            detail: { documentId: view.documentId, version: view.version }
          })
        );
    },
    [persistDraft]
  );

  useEffect(() => {
    if (!enabled) return;
    const requestGeneration = ++generation.current;
    recoveryReady.current = false;
    setRecovered(false);
    setOperations([]);
    queued.current.clear();
    let active = true;
    setLoading(true);
    setError('');
    const id = source.documentId || source.attachmentId || '';
    if (openIdentity.current.id !== id)
      openIdentity.current = { id, key: createClientCorrelationToken() };
    void (async () => {
      const opened = source.documentId
        ? { documentId: source.documentId }
        : await invokeOffice(
            'open',
            { attachmentId: source.attachmentId },
            openIdentity.current.key
          );
      // An idempotent open receipt can describe revision 1 forever. Never use
      // that receipt as the current editable model after a save or a reopen.
      const view = await invokeOffice('inspect', { documentId: opened.documentId });
      if (!active || generation.current !== requestGeneration) return;
      const primaryDraft = store.read(`office:${view.documentId}`);
      const legacyDraft = options.legacyScope
        ? legacyStore.read(`office:${view.documentId}`)
        : undefined;
      const recoveredDraft = primaryDraft ?? legacyDraft;
      recoveryOrigins.current =
        primaryDraft?.recoveryOrigins ??
        (legacyDraft && options.legacyScope ? [options.legacyScope] : []);
      if (recoveredDraft) {
        snapshotPending.current = recoveredDraft.snapshotPending;
        draftSequence.current = Number.isSafeInteger(recoveredDraft.draftSequence)
          ? recoveredDraft.draftSequence!
          : 0;
        const { baseline, draft: savedDraft } = recoveredDraft;
        if (
          baseline?.documentId !== view.documentId ||
          !Number.isSafeInteger(baseline.version) ||
          typeof baseline.digest !== 'string' ||
          !savedDraft?.staged ||
          !savedDraft.values ||
          Object.values(savedDraft.staged).some((commands) => !Array.isArray(commands))
        )
          throw new Error('本地草稿无法读取，恢复记录已保留。');
        const hasRecoveredWork =
          Object.values(savedDraft.staged).some((commands) => commands.length) ||
          recoveredDraft.pending ||
          recoveredDraft.acknowledged ||
          recoveredDraft.snapshotPending;
        if (!hasRecoveredWork) accept(view);
        else {
          if (recoveredDraft.acknowledged) {
            const recovered = await acknowledgedDraftView(
              view,
              recoveredDraft.acknowledged,
              recoveredDraft.inFlight
            );
            if (!active || generation.current !== requestGeneration) return;
            accept(recovered.view, recoveredDraft.inFlight);
            if (recovered.conflict) {
              sourceRebasePendingRef.current = false;
              setSourceRebasePending(false);
              setConflict(true);
              setError(
                '上次保存已完成，但服务器之后又有更新。后续未保存草稿已恢复，请核对后继续。'
              );
            }
          } else {
            accept(baseline, savedDraft);
            recoverySourceWindow.current = recoveredDraft.sourceWindow;
            pending.current = recoveredDraft.pending;
            inFlightEdits.current = recoveredDraft.inFlight;
            stagedSourceBaseline.current = recoveredDraft.sourceBaseline;
            sourceRebasePendingRef.current = recoveredDraft.sourceRebasePending;
            setSourceRebasePending(recoveredDraft.sourceRebasePending);
            if (pending.current) {
              setUncertain(true);
              setError('已恢复草稿，上次保存结果尚未确认。请重试同一操作以核对结果。');
            } else if (view.version !== baseline.version || view.digest !== baseline.digest) {
              setConflict(true);
              setError(
                '已恢复未保存草稿，但服务器内容已有更新。草稿和原始版本均已保留，请核对后继续。'
              );
            }
          }
          // Restored edits form one local undo step; undo must not revert a
          // committed server revision merely because in-memory history is empty.
          if (dirtyRef.current) draftPast.current = [{ staged: {}, values: {} }];
          setRecovered(true);
        }
      } else accept(view);
      recoveryOwner.current = store;
      recoveryReady.current = true;
      persistDraft();
    })()
      .catch((reason) => {
        if (active)
          setError(reason instanceof Error ? reason.message : '暂时无法打开文档，请重试。');
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [
    source.attachmentId,
    source.documentId,
    retry,
    accept,
    store,
    persistDraft,
    enabled,
    legacyStore,
    options.legacyScope
  ]);

  const refresh = useCallback(async () => {
    const baseline = current.current;
    if (!baseline || requestLock.current || pending.current) return;
    const requestGeneration = generation.current;
    const view = await invokeOffice('inspect', { documentId: baseline.documentId });
    if (
      !mounted.current ||
      generation.current !== requestGeneration ||
      current.current?.version !== baseline.version ||
      requestLock.current
    )
      return;
    if (acknowledged.current) {
      const resumed = inFlightEdits.current;
      const confirmed = await acknowledgedDraftView(view, acknowledged.current, resumed);
      if (
        !mounted.current ||
        generation.current !== requestGeneration ||
        current.current?.version !== baseline.version ||
        requestLock.current
      )
        return;
      inFlightEdits.current = { staged: {}, values: {} };
      accept(confirmed.view, resumed);
      if (confirmed.conflict) {
        setConflict(true);
        setError('本次修改已保存，但服务器之后又有更新。后续草稿已保留，请对照后继续。');
      }
      return;
    }
    if (view.version < baseline.version) return;
    if (view.version !== baseline.version || view.digest !== baseline.digest) {
      if (dirtyRef.current) {
        setConflict(true);
        setError('服务器内容已有更新，本地草稿和原始版本已保留，请核对后继续。');
      } else accept(view);
    }
  }, [accept]);

  const refreshOperations = useCallback(async () => {
    const baseline = current.current;
    if (!baseline) return false;
    const requestGeneration = generation.current;
    const stillCurrent = () =>
      mounted.current &&
      generation.current === requestGeneration &&
      current.current?.documentId === baseline.documentId &&
      current.current?.version === baseline.version &&
      current.current?.digest === baseline.digest;
    try {
      const view = await invokeOffice('listoperations', { documentId: baseline.documentId });
      if (
        !stillCurrent() ||
        view.documentId !== baseline.documentId ||
        view.version !== baseline.version ||
        view.digest !== baseline.digest
      )
        return false;
      setOperations(view.result?.operations ?? []);
      setOperationsVersion(baseline.version);
      setOperationsError('');
      return true;
    } catch {
      if (stillCurrent()) {
        setOperations([]);
        setOperationsVersion(baseline.version);
        setOperationsError('暂时无法读取操作记录，请重试。');
      }
      return false;
    }
  }, []);

  // Proposals are discovered while an agent is working; no reopen required.
  useEffect(() => {
    if (!document) return;
    let active = true,
      polling = false;
    const poll = async () => {
      if (polling || window.document.visibilityState === 'hidden') return;
      polling = true;
      try {
        await Promise.allSettled([
          refreshOperations(),
          listOfficeProposals(document.documentId).then((queue) => {
            if (active) setProposals(queue);
          }),
          refresh()
        ]);
      } finally {
        polling = false;
      }
    };
    void poll();
    const timer = window.setInterval(() => void poll(), 10000);
    window.addEventListener('focus', poll);
    const onDocumentUpdated = (event: Event) => {
      const detail = (event as CustomEvent<{ documentId: string; version?: number }>).detail;
      if (detail?.documentId !== document.documentId) return;
      if (
        detail.version !== undefined &&
        current.current?.version !== undefined &&
        detail.version <= current.current.version
      )
        return;
      // A Collaboration receipt is an explicit revision signal. Read Document
      // immediately even if the proposal endpoint is unavailable or the tab is hidden.
      void refresh().catch(() => undefined);
    };
    window.addEventListener('office-document-updated', onDocumentUpdated);
    return () => {
      active = false;
      window.clearInterval(timer);
      window.removeEventListener('focus', poll);
      window.removeEventListener('office-document-updated', onDocumentUpdated);
    };
  }, [document?.documentId, document?.version, refresh, refreshOperations]);

  const stage = (
    key: string,
    commands: OfficeCommand[],
    value?: string | Record<string, string>
  ) => {
    const editingDuringSave =
      requestLock.current &&
      activeOperation.current === 'transact' &&
      canStageDuringSave(
        current.current?.format,
        key,
        commands,
        Boolean(current.current?.result?.inspect?.partial)
      );
    if (
      (requestLock.current && !editingDuringSave) ||
      uncertain ||
      conflict ||
      (acknowledged.current && !editingDuringSave)
    )
      return;
    setRecovered(false);
    // A user may type back to the old inspected text while an earlier value
    // is being saved. That is still a new edit relative to the in-flight revision.
    const effectiveCommands =
      editingDuringSave && !commands.length && typeof value === 'string'
        ? key.startsWith('block:')
          ? [{ type: 'setTextBody' as const, blockId: key.slice('block:'.length), text: value }]
          : key.startsWith('cell:')
            ? [cellValueCommand(key, value)]
            : commands
        : commands;
    const wasDirty = Object.values(draft.current.staged).some((items) => items.length > 0);
    draftPast.current = [...draftPast.current.slice(-39), draft.current];
    draftFuture.current = [];
    const ordered = { ...draft.current.staged };
    delete ordered[key];
    const next = {
      staged: { ...ordered, [key]: effectiveCommands },
      values: {
        ...draft.current.values,
        ...(typeof value === 'string' ? { [key]: value } : (value ?? {}))
      }
    };
    const nextDirty = Object.values(next.staged).some((items) => items.length > 0);
    if (isSourceDocumentFormat(current.current?.format)) {
      if (!wasDirty && nextDirty && current.current)
        stagedSourceBaseline.current = {
          version: current.current.version,
          digest: current.current.digest
        };
      if (!nextDirty) stagedSourceBaseline.current = undefined;
    }
    draft.current = next;
    draftSequence.current += 1;
    dirtyRef.current = nextDirty || sourceRebasePendingRef.current;
    setStaged(next.staged);
    setValues(next.values);
    if (editingDuringSave) {
      inFlightEdits.current.staged[key] = effectiveCommands;
      if (typeof value === 'string') inFlightEdits.current.values[key] = value;
      else if (value) Object.assign(inFlightEdits.current.values, value);
    }
    persistDraft();
  };

  const rebaseSource = (
    version: number,
    digest: string,
    commands: OfficeCommand[],
    value: string,
    key = 'source-window'
  ): boolean => {
    if (
      !sourceRebasePendingRef.current ||
      requestLock.current ||
      current.current?.version !== version ||
      current.current.digest !== digest
    )
      return false;
    if (
      Object.entries(draft.current.staged).filter(
        ([draftKey, items]) => draftKey.startsWith('source-window') && items.length
      ).length > 1
    ) {
      setError('多个原文窗口有未保存修改，需逐段核对当前版本后继续；全部草稿仍保留。');
      return false;
    }
    stage(key, commands, value);
    stagedSourceBaseline.current = commands.length ? { version, digest } : undefined;
    sourceRebasePendingRef.current = false;
    setSourceRebasePending(false);
    dirtyRef.current = commands.length > 0;
    return true;
  };

  // Real-time editing (WPS-style): every finished gesture commits its own
  // atomic revision immediately. Commands fired while a request is in flight
  // queue per key and the newest one wins, so rapid clicks never pile up.
  const queued = useRef(new Map<string, { commands: OfficeCommand[]; value?: string }>());
  const applyRef = useRef<(key: string, commands: OfficeCommand[], value?: string) => void>(
    () => {}
  );
  const drainQueue = () => {
    while (queued.current.size) {
      const [key, queuedEdit] = queued.current.entries().next().value!;
      queued.current.delete(key);
      let commands = queuedEdit.commands;
      if (key.startsWith('text:') && queuedEdit.value !== undefined) {
        const element = current.current?.result?.inspect?.slides
          ?.flatMap((slide) => slide.elements ?? [])
          .find((item) => item.elementId === key.slice('text:'.length));
        if (!element) {
          const remaining = new Map([[key, queuedEdit], ...queued.current]);
          setStaged((previous) => ({
            ...previous,
            ...Object.fromEntries(
              [...remaining].map(([draftKey, item]) => [draftKey, item.commands])
            )
          }));
          dirtyRef.current = true;
          queued.current.clear();
          setConflict(true);
          setError('此幻灯片元素已被更改，本地文字已保留。请核对后再保存。');
          return;
        }
        commands = pptTextCommands(element, queuedEdit.value);
      }
      if (!commands.length) continue;
      applyRef.current(key, commands, queuedEdit.value);
      return;
    }
  };
  const apply = (
    key: string,
    commands: OfficeCommand[],
    value?: string,
    expected?: { version: number; digest: string }
  ): Promise<boolean> | undefined => {
    const baseline = current.current;
    if (!baseline || conflict || uncertain || awaitingRefresh || acknowledged.current)
      return undefined;
    if (expected && (baseline.version !== expected.version || baseline.digest !== expected.digest))
      return Promise.resolve(false);
    draft.current = {
      staged: { ...draft.current.staged, [key]: commands },
      values: { ...draft.current.values, ...(value === undefined ? {} : { [key]: value }) }
    };
    draftSequence.current += 1;
    dirtyRef.current = true;
    setStaged(draft.current.staged);
    setValues(draft.current.values);
    persistDraft();
    if (requestLock.current || pending.current) {
      if (expected) return Promise.resolve(false);
      queued.current.set(key, { commands, value });
      inFlightEdits.current.staged[key] = commands;
      if (value !== undefined) inFlightEdits.current.values[key] = value;
      persistDraft();
      return undefined;
    }
    return (async () => {
      const saved = await execute({
        operation: 'transact',
        input: {
          documentId: baseline.documentId,
          commands,
          baseVersion: expected?.version ?? baseline.version,
          baseDigest: expected?.digest ?? baseline.digest
        },
        key: createClientCorrelationToken()
      });
      if (!saved && !pending.current) {
        setStaged((previous) => ({ ...previous, [key]: commands }));
        dirtyRef.current = true;
      }
      if (saved) drainQueue();
      else if (!pending.current) {
        setStaged((previous) => ({
          ...previous,
          ...Object.fromEntries(
            [...queued.current].map(([queuedKey, item]) => [queuedKey, item.commands])
          )
        }));
        queued.current.clear();
      }
      return saved;
    })();
  };
  applyRef.current = apply;

  const execute = async (
    request: Pending,
    onReceipt?: (receipt: OfficeDocument) => void
  ): Promise<boolean> => {
    if (requestLock.current) return false;
    const priorVersion = current.current?.version;
    const priorDigest = current.current?.digest;
    const resumingPending = pending.current?.key === request.key;
    requestLock.current = true;
    activeOperation.current = request.operation;
    if (!resumingPending) {
      // Remaining real-time gestures must survive a refresh while this receipt
      // is pending, including gestures queued before the current request.
      inFlightEdits.current = {
        staged: Object.fromEntries([...queued.current].map(([key, edit]) => [key, edit.commands])),
        values: Object.fromEntries(
          [...queued.current].flatMap(([key, edit]) =>
            edit.value === undefined ? [] : [[key, edit.value]]
          )
        )
      };
      if (request.operation === 'reject') inFlightEdits.current = structuredClone(draft.current);
    }
    pending.current = request;
    persistDraft();
    setBusy(request.operation);
    setError('');
    try {
      let result: OfficeDocument;
      try {
        result = await invokeOffice(request.operation, request.input, request.key);
      } catch (reason) {
        const unknown =
          !(reason instanceof ApiError) || reason.status === 0 || reason.status >= 500;
        if (!unknown) throw reason;
        // A lost response is resolved through a read; it does not dispatch another write.
        try {
          result = await invokeOffice('getoperation', {
            documentId: request.input.documentId,
            requestKey: request.key
          });
        } catch {
          throw reason;
        }
      }
      // Once acknowledged, never retry the mutation merely because a later
      // inspect/download failed. It already has an immutable receipt.
      pending.current = undefined;
      onReceipt?.(result);
      if (request.operation === 'export') {
        if (!result.attachmentId) throw new Error('导出未返回可下载附件。');
        // The degradation report (substituted fonts, host-verified candidates)
        // stays visible after the download so the user can act on it.
        setExportNotice({
          at: Date.now(),
          name: result.name || source.name,
          pdf: result.pdf
        });
        setExportFailure(null);
        try {
          await downloadOfficeAttachment(result.attachmentId, result.name || source.name);
        } catch {
          // The export itself succeeded — the attachment is published; only
          // the browser transfer failed. Offer an honest download retry, not
          // a re-export (E-05: no temp outcome masquerades as either). This
          // notice is the single failure surface: also setting the generic
          // error would render a second, non-actionable alert beside it.
          setExportFailure({
            at: Date.now(),
            attachmentId: result.attachmentId,
            name: result.name || source.name,
            view: { message: '导出已生成，但下载未完成，可重试下载。', retryable: true }
          });
          return false;
        }
      } else {
        acknowledged.current = result;
        persistDraft();
        // A mutation receipt may include metadata under `result.inspect` without
        // the full slide/block/sheet model. Never mount that partial view as the
        // editable document: it can leave the PPT canvas loading indefinitely.
        const view = await invokeOffice('inspect', { documentId: result.documentId });
        if (
          view.documentId !== result.documentId ||
          view.version < result.version ||
          (view.version === result.version && view.digest !== result.digest)
        ) {
          throw new Error('刚保存的内容尚未载入，请稍后重试。');
        }
        const resumed = inFlightEdits.current;
        const confirmed = await acknowledgedDraftView(view, result, resumed);
        if (confirmed.conflict) {
          // Another writer committed between our receipt and readback. Do not
          // silently rebase later typing onto that writer's document. Restore
          // our exact confirmed version and keep the later draft for comparison.
          inFlightEdits.current = { staged: {}, values: {} };
          if (mounted.current) {
            accept(confirmed.view, resumed);
            setConflict(true);
            setError('本次修改已保存，但服务器之后又有更新。后续草稿已保留，请对照后继续。');
          }
          return false;
        }
        inFlightEdits.current = { staged: {}, values: {} };
        if (mounted.current) {
          if (
            request.operation === 'reject' &&
            view.version === priorVersion &&
            view.digest === priorDigest
          ) {
            acknowledged.current = undefined;
            setAwaitingRefresh(false);
            setError('');
          } else accept(view, resumed);
        }
      }
      if (mounted.current) {
        setUncertain(false);
        void listOfficeProposals(result.documentId)
          .then((queue) => {
            if (mounted.current && current.current?.documentId === result.documentId)
              setProposals(queue);
          })
          .catch(() => undefined);
      }
      return true;
    } catch (reason) {
      if (!mounted.current) return false;
      if (request.operation === 'export') {
        // E-05: export failures get their own honest surface. Export is
        // read-only — there is no draft to preserve and no uncertain commit
        // to reconcile, so the generic save-error copy (未保存草稿已保留)
        // would misstate what happened. The source document stays editable.
        pending.current = undefined;
        setConflict(false);
        setUncertain(false);
        const view = describeExportFailure(reason);
        setExportFailure({
          at: Date.now(),
          ...(request.input['targetFormat'] === 'pdf' ? { targetFormat: 'pdf' } : {}),
          ...(request.input['options']
            ? { options: request.input['options'] as OfficePdfExportOptions }
            : {}),
          view
        });
        setError(
          view.retryable ? `导出失败：${view.message}原文档未受影响。` : `导出失败：${view.message}`
        );
        return false;
      }
      if (acknowledged.current) {
        // The plugin already committed the edit. Keep the visible draft but
        // freeze its baseline; recovering this state performs reads only.
        setAwaitingRefresh(true);
        setUncertain(false);
        setError('修改已保存，正在重新载入内容。');
        return false;
      }
      const isConflict = reason instanceof ApiError && reason.status === 409;
      const ambiguous =
        Boolean(pending.current) &&
        (!(reason instanceof ApiError) || reason.status === 0 || reason.status >= 500);
      if (!ambiguous) pending.current = undefined;
      setConflict(isConflict);
      setUncertain(ambiguous);
      setError(
        isConflict
          ? '这处内容存在相互冲突的修改，草稿已保留。请核对这处内容。'
          : ambiguous
            ? '暂未能确认保存结果，修改已保留。恢复连接后可继续确认。'
            : reason instanceof Error
              ? `${reason.message}；未保存草稿已保留。`
              : '操作失败，本地修改已保留。'
      );
      return false;
    } finally {
      requestLock.current = false;
      activeOperation.current = undefined;
      persistDraft();
      if (mounted.current) setBusy('');
    }
  };

  // W-03: staged run formats must apply to the text they were set on. Text
  // drafts (setTextBody) go first so the backend validates and applies run
  // ranges against the final text; a run range that no longer fits the final
  // text is cancelled with a notice instead of failing the whole transaction.
  const composeStagedCommands = (
    commands: OfficeCommand[]
  ): { commands: OfficeCommand[]; droppedRuns: boolean } => {
    if (!commands.some((command) => command.type === 'setRunStyle'))
      return { commands, droppedRuns: false };
    const texts = new Map<string, string>();
    for (const block of current.current?.result?.inspect?.blocks ?? [])
      texts.set(block.blockId, block.text ?? '');
    for (const command of commands)
      if (command.type === 'setTextBody') texts.set(String(command.blockId), String(command.text));
    let droppedRuns = false;
    const ordered = [
      ...commands.filter((command) => command.type === 'setTextBody'),
      ...commands.filter((command) => command.type !== 'setTextBody')
    ].filter((command) => {
      if (command.type !== 'setRunStyle') return true;
      const start = command.start;
      const count = command.count;
      if (typeof start !== 'number' || typeof count !== 'number') return true;
      const text = texts.get(String(command.blockId));
      if (text !== undefined && start + count > [...text].length) {
        droppedRuns = true;
        return false;
      }
      return true;
    });
    return { commands: ordered, droppedRuns };
  };
  // The cancellation notice is set after a successful save: execute() clears
  // the error line on its own success path.
  const runFormatDropNotice = () =>
    setError('文字已修改，部分选区格式已取消，请重新选择后再设置。');

  const run = async (operation: OfficeOperation, extra: Record<string, unknown> = {}) => {
    if (
      !document ||
      conflict ||
      requestLock.current ||
      acknowledged.current ||
      sourceRebasePendingRef.current
    )
      return Promise.resolve(false);
    if (pending.current) return execute(pending.current);
    if (
      (extra.baseVersion !== undefined && extra.baseVersion !== current.current?.version) ||
      (extra.baseDigest !== undefined && extra.baseDigest !== current.current?.digest)
    ) {
      setError('确认期间保存版本已变化，请重新核对；未执行恢复。');
      return false;
    }
    const snapshotConfirmation = operation === 'confirm' && typeof extra.snapshotId === 'string';
    if (snapshotConfirmation && extra.draftSequence !== draftSequence.current) {
      setError('建议生成后草稿已有新修改，请重新核对当前草稿；新输入已保留。');
      return false;
    }
    if (
      dirty &&
      [
        'inspect',
        'render',
        'listproposals',
        'capabilities',
        'snapshot',
        'propose',
        'listoperations',
        'getoperation',
        'readreference'
      ].includes(operation)
    )
      return false; // Read/preview paths must use the immutable draft capture.
    if (dirty && operation !== 'transact' && operation !== 'reject' && !snapshotConfirmation) {
      const sourceBaseline = isSourceDocumentFormat(document.format)
        ? (stagedSourceBaseline.current ?? { version: document.version, digest: document.digest })
        : undefined;
      const composed = composeStagedCommands(Object.values(staged).flat());
      const saved = await execute({
        operation: 'transact',
        input: {
          documentId: document.documentId,
          commands: composed.commands,
          baseVersion: sourceBaseline?.version ?? document.version,
          baseDigest: sourceBaseline?.digest ?? document.digest
        },
        key: createClientCorrelationToken()
      });
      if (!saved) return false;
      if (composed.droppedRuns) runFormatDropNotice();
    }
    // Export is pinned to the version actually inspected after saving. The
    // render's document may still hold the pre-save version in this async call.
    const baseline = current.current;
    if (!baseline || baseline.documentId !== document.documentId) return false;
    let composedRuns: { droppedRuns: boolean } | undefined;
    if (operation === 'transact') {
      const composed = composeStagedCommands([
        ...Object.values(draft.current.staged).flat(),
        ...((extra.commands as OfficeCommand[] | undefined) ?? [])
      ]);
      if (!composed.commands.length) {
        if (composed.droppedRuns) runFormatDropNotice();
        return true;
      }
      composedRuns = composed;
      extra = { ...extra, commands: composed.commands };
    }
    const sourceBaseline = stagedSourceBaseline.current ?? {
      version: baseline.version,
      digest: baseline.digest
    };
    const saved = await execute({
      operation,
      input: {
        documentId: document.documentId,
        ...(operation === 'export' ? { targetVersion: baseline.version } : {}),
        ...extra,
        ...(['transact', 'compose', 'undo', 'restoreversion', 'confirm', 'reject'].includes(
          operation
        )
          ? { baseVersion: sourceBaseline.version, baseDigest: sourceBaseline.digest }
          : {})
      },
      key: createClientCorrelationToken()
    });
    if (saved && composedRuns?.droppedRuns) runFormatDropNotice();
    return saved;
  };
  const keepDraft = async () => {
    if (!document || requestLock.current || pending.current) return;
    setLoading(true);
    try {
      const view = await invokeOffice('inspect', { documentId: document.documentId });
      current.current = view;
      setDocument(view);
      const rebase =
        isSourceDocumentFormat(view.format) &&
        Object.entries(draft.current.staged).some(
          ([key, commands]) => key.startsWith('source-window') && commands.length
        );
      sourceRebasePendingRef.current = rebase;
      setSourceRebasePending(rebase);
      stagedSourceBaseline.current = undefined;
      recoverySourceWindow.current = undefined;
      persistDraft();
      setConflict(false);
      setError('已载入当前内容，你的修改已保留，可以继续编辑并保存。');
    } catch {
      setError('当前内容暂时无法载入，修改已保留。');
    } finally {
      setLoading(false);
    }
  };
  const discard = async () => {
    if (requestLock.current || pending.current) return;
    if (
      dirty &&
      !(await modal.confirm({
        title: '放弃未保存的本地修改并载入最新版？',
        okText: '放弃修改',
        cancelText: '继续编辑',
        okButtonProps: { danger: true }
      }))
    )
      return;
    setLoading(true);
    try {
      if (document) {
        const view = await invokeOffice('inspect', { documentId: document.documentId });
        if (acknowledged.current && view.version < acknowledged.current.version)
          throw new Error('尚未读到保存版本');
        accept(view);
        setExportNotice(null);
      }
    } catch {
      setError(
        acknowledged.current
          ? '修改已保存，最新内容仍未载入，请重试刷新。'
          : '载入失败，本地修改仍然保留。'
      );
    } finally {
      setLoading(false);
    }
  };

  const restoreDraft = (next: Draft) => {
    draftSequence.current += 1;
    draft.current = next;
    dirtyRef.current = Object.values(next.staged).some((commands) => commands.length > 0);
    setStaged(next.staged);
    setValues(next.values);
    persistDraft();
  };
  const undo = async () => {
    if (requestLock.current || pending.current || conflict || uncertain || awaitingRefresh)
      return false;
    if (dirtyRef.current && draftPast.current.length) {
      draftFuture.current.push(draft.current);
      restoreDraft(draftPast.current.pop()!);
      return true;
    }
    const before = current.current;
    if (!before || before.version < 2) return false;
    if (historyRequestLock.current) return false;
    historyRequestLock.current = true;
    const sequence = draftSequence.current;
    try {
      const ledger = await invokeOffice('listoperations', { documentId: before.documentId });
      if (
        !mounted.current ||
        ledger.version !== current.current?.version ||
        ledger.digest !== current.current.digest ||
        draftSequence.current !== sequence ||
        dirtyRef.current
      )
        return false;
      const rows = ledger.result?.operations ?? (before.operation ? [before.operation] : []);
      const candidate = rows.find(
        (row) =>
          row.baseVersion > 0 &&
          row.baseDigest !== row.resultDigest &&
          !row.revertedByOperationId &&
          (row.reversionDepth ?? 0) % 2 === 0
      );
      if (!candidate) return false;
      return await run('undo', {
        operationId: candidate.id,
        baseVersion: before.version,
        baseDigest: before.digest
      });
    } catch (reason) {
      if (mounted.current)
        setError(reason instanceof Error ? reason.message : '暂时无法读取操作账本，请重试。');
      return false;
    } finally {
      historyRequestLock.current = false;
    }
  };
  const redo = async () => {
    if (requestLock.current || pending.current || conflict || uncertain || awaitingRefresh)
      return false;
    const next = draftFuture.current.pop();
    if (next) {
      draftPast.current.push(draft.current);
      restoreDraft(next);
      return true;
    }
    const before = current.current;
    const target =
      before?.operation && (before.operation.reversionDepth ?? 0) % 2 === 1
        ? before.operation.id
        : undefined;
    if (target === undefined || !before) return false;
    const saved = await run('undo', { operationId: target });
    return saved;
  };

  const captureRequest: OfficeRequestPreparer = (references) => {
    const baseline = current.current;
    if (
      !baseline ||
      requestLock.current ||
      pending.current ||
      acknowledged.current ||
      conflict ||
      uncertain ||
      awaitingRefresh ||
      sourceRebasePendingRef.current
    )
      throw new Error('文档尚未取得确定保存状态，不能开始新的文档请求。');
    if (
      references.some(
        ({ selection, savedDigest }) =>
          selection.documentId !== baseline.documentId ||
          selection.version !== baseline.version ||
          (savedDigest ?? selection.digest) !== baseline.digest
      )
    )
      throw new Error('引用版本已变化，请重新核对原范围后再发送。');
    const direct = references.some((reference) => reference.intent === 'direct');
    const frozen = structuredClone(draft.current);
    const sequence = draftSequence.current;
    const commands = Object.values(frozen.staged).flat();
    const scoped = references.some(
      ({ selection }) =>
        selection.blockId ||
        selection.slideId ||
        selection.elementId ||
        selection.sheetId ||
        selection.endCharacter !== undefined
    );
    const stableAnchorCommands = new Set([
      'setTextBody',
      'setParagraphStyle',
      'setRunStyle',
      'replaceText',
      'replaceTextRange',
      'replaceAllText',
      'setTableCell',
      'setCellFormula',
      'setCellStyle',
      'setRangeStyle',
      'setRangeValues',
      'setNotes',
      'patchSourceRange',
      'replaceSourceText'
    ]);
    if (scoped && commands.some((command) => !stableAnchorCommands.has(command.type)))
      throw new Error('草稿含结构变更，引用位置需要重新核对；原稿未保存，请求未派发。');
    if (
      commands.length &&
      isSourceDocumentFormat(baseline.format) &&
      references.some(
        (reference) =>
          reference.selection.endCharacter !== undefined && reference.draftSequence !== sequence
      )
    )
      throw new Error('文本草稿已改变选区位置，请重新核对选区后再发送。');
    let started = false;
    return {
      draftSequence: sequence,
      async prepare() {
        if (started) throw new Error('本次草稿准备已启动，请先核对其保存结果。');
        started = true;
        if (
          draftSequence.current !== sequence ||
          current.current?.version !== baseline.version ||
          current.current?.digest !== baseline.digest ||
          current.current?.documentId !== baseline.documentId
        )
          throw new Error('冻结后文档或草稿已变化，请重新准备请求。');
        if (commands.length) {
          if (!direct) {
            const reuse = references[0];
            if (
              reuse?.snapshotId &&
              references.every(
                (reference) =>
                  reference.snapshotId === reuse.snapshotId &&
                  reference.draftSequence === sequence &&
                  reference.savedDigest === baseline.digest
              )
            ) {
              try {
                const view = await invokeOffice('inspect', {
                  documentId: baseline.documentId,
                  snapshotId: reuse.snapshotId
                });
                if (
                  view.documentId !== baseline.documentId ||
                  view.version !== baseline.version ||
                  view.digest !== reuse.selection.digest ||
                  view.snapshot !== true
                )
                  throw new Error('已引用草稿快照不匹配，原请求仍保留。');
                return {
                  documentId: view.documentId,
                  version: view.version,
                  digest: view.digest,
                  snapshotId: reuse.snapshotId,
                  savedDigest: baseline.digest
                };
              } catch (cause) {
                if (!(cause instanceof ApiError) || cause.status !== 404) throw cause;
              }
            }
            const input = {
              documentId: baseline.documentId,
              baseVersion: baseline.version,
              baseDigest: baseline.digest,
              commands,
              draftSequence: sequence
            };
            const existing = snapshotPending.current;
            const key =
              existing && JSON.stringify(existing.input) === JSON.stringify(input)
                ? existing.key
                : createClientCorrelationToken();
            snapshotPending.current = { operation: 'snapshot', input, key };
            persistDraft();
            let snapshot: OfficeDocument;
            try {
              snapshot = await invokeOffice('snapshot', input, key);
            } catch (cause) {
              if (cause instanceof ApiError && cause.status > 0 && cause.status < 500) throw cause;
              snapshot = await invokeOffice('snapshot', input, key);
            }
            if (
              snapshot.documentId !== baseline.documentId ||
              snapshot.version !== baseline.version ||
              snapshot.savedDigest !== baseline.digest ||
              snapshot.draftSequence !== sequence ||
              !snapshot.snapshotId ||
              snapshot.snapshot !== true
            )
              throw new Error('草稿快照未返回匹配的内容和保存基线，请求没有派发。');
            snapshotPending.current = undefined;
            persistDraft();
            return {
              documentId: snapshot.documentId,
              version: snapshot.version,
              digest: snapshot.digest,
              snapshotId: snapshot.snapshotId,
              savedDigest: snapshot.savedDigest
            };
          }
          let receipt: OfficeDocument | undefined;
          const saved = await execute(
            {
              operation: 'transact',
              input: {
                documentId: baseline.documentId,
                baseVersion: baseline.version,
                baseDigest: baseline.digest,
                commands
              },
              key: createClientCorrelationToken()
            },
            (result) => {
              receipt = result;
            }
          );
          if (!saved) throw new Error('目标草稿保存尚未确认；保留请求，恢复保存结果后重试。');
          if (
            !receipt ||
            current.current?.documentId !== receipt.documentId ||
            current.current?.version !== receipt.version ||
            current.current?.digest !== receipt.digest
          )
            throw new Error('草稿已保存，但回读时出现其他更新；请求未派发，请核对实际保存版本。');
        }
        const prepared = current.current;
        if (!prepared || prepared.documentId !== baseline.documentId)
          throw new Error('目标文档视图已改变，请求没有派发。');
        return {
          documentId: prepared.documentId,
          version: prepared.version,
          digest: prepared.digest
        };
      }
    };
  };

  return {
    autoSave,
    setAutoSave,
    document,
    staged,
    values,
    dirty,
    proposals,
    operations,
    operationsReady: operationsVersion === document?.version,
    operationsError,
    refreshOperations,
    capabilities,
    loading,
    busy,
    exportNotice,
    clearExportNotice: () => setExportNotice(null),
    exportFailure,
    clearExportFailure: () => setExportFailure(null),
    retryExport: async () => {
      const failure = exportFailure;
      if (!failure || !current.current) return false;
      // A published attachment only needs the transfer retried; an export
      // that never completed re-runs the same export request.
      if (failure.attachmentId) {
        try {
          await downloadOfficeAttachment(failure.attachmentId, failure.name || source.name);
          setExportFailure(null);
          return true;
        } catch {
          // The transfer-retry notice stays visible as the single actionable
          // failure surface; the user can retry again from it.
          return false;
        }
      }
      return run('export', {
        ...(failure.targetFormat === 'pdf' ? { targetFormat: 'pdf' } : {}),
        ...(failure.options ? { options: failure.options } : {})
      });
    },
    error: recoveryError || error,
    recovered,
    recoverySourceWindow: recoverySourceWindow.current,
    rememberSourceWindow: (view: OfficeDocument) => {
      if (
        draft.current.staged['source-window']?.length &&
        recoverySourceWindow.current &&
        recoverySourceWindow.current.result?.inspect?.startCharacter !==
          view.result?.inspect?.startCharacter
      )
        return;
      recoverySourceWindow.current = view;
    },
    conflict,
    uncertain,
    awaitingRefresh,
    sourceRebasePending,
    stage,
    rebaseSource,
    undo,
    redo,
    canUndo:
      dirty ||
      Boolean(
        document?.operationId &&
        document.operation &&
        document.operation.baseVersion >= 1 &&
        (document.operation.reversionDepth ?? 0) % 2 === 0
      ) ||
      operations.some(
        (row) =>
          row.baseVersion > 0 && !row.revertedByOperationId && (row.reversionDepth ?? 0) % 2 === 0
      ),
    canRedo:
      draftFuture.current.length > 0 ||
      Boolean(document?.operation && (document.operation.reversionDepth ?? 0) % 2 === 1),
    apply,
    run,
    refresh,
    discard,
    keepDraft,
    reload: () => setRetry((value) => value + 1),
    save: () => run('transact'),
    captureRequest,
    draftSequence: draftSequence.current,
    retryPending: () => (pending.current ? execute(pending.current) : Promise.resolve(false)),
    canLeave: () =>
      !requestLock.current &&
      ((!dirtyRef.current && !pending.current) ||
        (store.enabled && persistDraft()) ||
        Promise.resolve(
          modal.confirm({
            title: '文档有未保存或尚未确认的修改，仍然关闭？',
            content: source.name,
            okText: '放弃修改并关闭',
            cancelText: '继续编辑',
            okButtonProps: { danger: true }
          })
        ).then(async (confirmed) => {
          if (!confirmed || requestLock.current) return false;
          const baseline = current.current;
          if (!baseline) return true;
          // Tab hosts retain document sessions for conversation proposals.
          // Closing a tab therefore cannot rely on unmount to discard drafts.
          requestLock.current = true;
          try {
            const view = pending.current
              ? await invokeOffice('inspect', { documentId: baseline.documentId })
              : { ...baseline };
            pending.current = undefined;
            inFlightEdits.current = { staged: {}, values: {} };
            accept(view);
            return true;
          } catch {
            setError('尚未确认保存结果，修改仍保留，请重试。');
            return false;
          } finally {
            requestLock.current = false;
          }
        }))
  };
}
export type OfficeSession = ReturnType<typeof useOfficeSessionController>;

/** Consumers have independent view state; exactly one controller owns the draft. */
export function useOfficeSession(source: OfficeSource): OfficeSession {
  const registry = useContext(OfficeSessionContext);
  const legacyScope = useContext(EditorDraftScope);
  const fallback = useOfficeSessionController(source, { enabled: !registry });
  const [binding, setBinding] = useState<{
    key: string;
    registry: typeof registry;
    id?: string;
    error?: string;
  }>();
  const [retryBinding, setRetryBinding] = useState(0);
  const key = JSON.stringify([source.documentId, source.attachmentId, legacyScope]);
  const visibleBinding =
    binding?.key === key && binding.registry === registry ? binding : undefined;
  const id = visibleBinding?.id;
  useEffect(() => {
    if (!registry) return;
    let active = true;
    let release: (() => void) | undefined;
    void registry
      .acquire(source, legacyScope)
      .then((documentId) => {
        if (!active) return;
        release = registry.retainView(documentId);
        setBinding({ key, registry, id: documentId });
      })
      .catch((reason: unknown) => {
        if (active)
          setBinding({
            key,
            registry,
            error: reason instanceof Error ? reason.message : '暂时无法恢复文档，请重试。'
          });
      });
    return () => {
      active = false;
      release?.();
    };
  }, [registry, source.documentId, source.attachmentId, legacyScope, key, retryBinding]);
  const subscribe = useCallback(
    (listener: () => void) => registry?.subscribe(listener) ?? (() => {}),
    [registry]
  );
  const getSnapshot = useCallback(() => (id ? registry?.get(id) : undefined), [registry, id]);
  const shared = useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
  if (!registry) return fallback;
  if (!shared)
    return {
      ...fallback,
      loading: !visibleBinding?.error,
      error: visibleBinding?.error ?? '',
      reload: () => setRetryBinding((value) => value + 1)
    };
  return { ...shared, canLeave: () => (registry.viewCount(id!) > 1 ? true : shared.canLeave()) };
}
