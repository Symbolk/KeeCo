import { useCallback, useEffect, useRef, useState } from 'react';
import { ApiError } from '../api/errors';
import { createClientRandomId } from '../api/idempotency';
import {
  downloadOfficeAttachment,
  fetchOfficeCapabilities,
  invokeOffice,
  listOfficeProposals,
  isSourceDocumentFormat,
  type OfficeCapabilities,
  type OfficeCommand,
  type OfficeDocument,
  type OfficeOperation,
  type OfficeProposalSummary
} from '../api/office';

export interface OfficeSource {
  attachmentId?: string;
  documentId?: string;
  name: string;
}
type Pending = { operation: OfficeOperation; input: Record<string, unknown>; key: string };

/** Shared human/agent edit session. Only the native plugin commits bytes;
 * drafts stay attached to the inspected baseline until explicitly saved. */
export function useOfficeSession(source: OfficeSource) {
  const [document, setDocument] = useState<OfficeDocument>();
  const [staged, setStaged] = useState<Record<string, OfficeCommand[]>>({});
  const [values, setValues] = useState<Record<string, string>>({});
  type Draft = { staged: Record<string, OfficeCommand[]>; values: Record<string, string> };
  const draft = useRef<Draft>({ staged: {}, values: {} });
  const draftPast = useRef<Draft[]>([]);
  const draftFuture = useRef<Draft[]>([]);
  const undoVersions = useRef<number[]>([]);
  const redoVersions = useRef<number[]>([]);
  const [, refreshHistory] = useState(0);
  draft.current = { staged, values };
  const [proposals, setProposals] = useState<OfficeProposalSummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [conflict, setConflict] = useState(false);
  const [uncertain, setUncertain] = useState(false);
  const [awaitingRefresh, setAwaitingRefresh] = useState(false);
  const [retry, setRetry] = useState(0);
  const [capabilities, setCapabilities] = useState<OfficeCapabilities>();
  const current = useRef(document);
  const dirty = !awaitingRefresh && Object.values(staged).some((commands) => commands.length > 0);
  const dirtyRef = useRef(dirty);
  const pending = useRef<Pending | undefined>(undefined);
  const stagedSourceBaseline = useRef<{ version: number; digest: string } | undefined>(undefined);
  const acknowledged = useRef<OfficeDocument | undefined>(undefined);
  const requestLock = useRef(false);
  const mounted = useRef(true);
  const generation = useRef(0);
  const openIdentity = useRef({ id: '', key: '' });
  current.current = document;
  dirtyRef.current = dirty;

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
    let active = true;
    void fetchOfficeCapabilities()
      .then((view) => {
        if (active) setCapabilities(view);
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, []);

  const accept = useCallback((view: OfficeDocument) => {
    const previous = current.current;
    current.current = view;
    dirtyRef.current = false;
    setDocument(view);
    setStaged({});
    setValues({});
    draft.current = { staged: {}, values: {} };
    draftPast.current = [];
    draftFuture.current = [];
    setError('');
    setConflict(false);
    setUncertain(false);
    setAwaitingRefresh(false);
    acknowledged.current = undefined;
    stagedSourceBaseline.current = undefined;
    if (previous?.documentId !== view.documentId || previous?.version !== view.version)
      window.dispatchEvent(
        new CustomEvent('office-document-updated', {
          detail: { documentId: view.documentId, version: view.version }
        })
      );
  }, []);

  useEffect(() => {
    const requestGeneration = ++generation.current;
    undoVersions.current = [];
    redoVersions.current = [];
    queued.current.clear();
    let active = true;
    setLoading(true);
    setError('');
    const id = source.documentId || source.attachmentId || '';
    if (openIdentity.current.id !== id) openIdentity.current = { id, key: createClientRandomId() };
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
      if (active && generation.current === requestGeneration) accept(view);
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
  }, [source.attachmentId, source.documentId, retry, accept]);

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
      if (view.version < acknowledged.current.version) {
        throw new Error('刚保存的内容尚未载入，请稍后重试。');
      }
      accept(view);
      return;
    }
    if (view.version < baseline.version) return;
    if (view.version !== baseline.version || view.digest !== baseline.digest) {
      if (dirtyRef.current) {
        current.current = view;
        setDocument(view);
      } else accept(view);
    }
  }, [accept]);

  // Proposals are discovered while an agent is working; no reopen required.
  useEffect(() => {
    if (!document) return;
    let active = true,
      polling = false;
    const poll = async () => {
      if (polling || window.document.visibilityState === 'hidden') return;
      polling = true;
      try {
        const queue = await listOfficeProposals(document.documentId);
        if (active) setProposals(queue);
        if (active) await refresh();
      } catch {
        /* Keep prior queue; an offline poll must not discard review state. */
      } finally {
        polling = false;
      }
    };
    void poll();
    const timer = window.setInterval(() => void poll(), 10000);
    window.addEventListener('focus', poll);
    const onDocumentUpdated = (event: Event) => {
      const detail = (event as CustomEvent<{ documentId: string; version?: number }>).detail;
      if (detail?.documentId === document.documentId && detail.version !== current.current?.version)
        void poll();
    };
    window.addEventListener('office-document-updated', onDocumentUpdated);
    return () => {
      active = false;
      window.clearInterval(timer);
      window.removeEventListener('focus', poll);
      window.removeEventListener('office-document-updated', onDocumentUpdated);
    };
  }, [document?.documentId, document?.version, refresh]);

  const stage = (
    key: string,
    commands: OfficeCommand[],
    value?: string | Record<string, string>
  ) => {
    if (requestLock.current || uncertain || conflict || acknowledged.current) return;
    const wasDirty = Object.values(draft.current.staged).some((items) => items.length > 0);
    draftPast.current = [...draftPast.current.slice(-39), draft.current];
    draftFuture.current = [];
    redoVersions.current = [];
    const ordered = { ...draft.current.staged };
    delete ordered[key];
    const next = {
      staged: { ...ordered, [key]: commands },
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
    dirtyRef.current = nextDirty;
    setStaged(next.staged);
    setValues(next.values);
  };

  // Real-time editing (WPS-style): every finished gesture commits its own
  // atomic revision immediately. Commands fired while a request is in flight
  // queue per key and the newest one wins, so rapid clicks never pile up.
  const queued = useRef(new Map<string, OfficeCommand[]>());
  const applyRef = useRef<(key: string, commands: OfficeCommand[], value?: string) => void>(
    () => {}
  );
  const drainQueue = () => {
    const entry = queued.current.entries().next();
    if (entry.done) return;
    queued.current.delete(entry.value[0]);
    applyRef.current(entry.value[0], entry.value[1]);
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
    if (value !== undefined) setValues((previous) => ({ ...previous, [key]: value }));
    if (requestLock.current || pending.current) {
      if (expected) return Promise.resolve(false);
      queued.current.set(key, commands);
      return undefined;
    }
    return (async () => {
      const saved = await execute({
        operation: 'transact',
        input: {
          documentId: baseline.documentId,
          commands,
          ...(expected ? { baseVersion: expected.version, baseDigest: expected.digest } : {})
        },
        key: createClientRandomId()
      });
      if (!saved && !pending.current) {
        setStaged((previous) => ({ ...previous, [key]: commands }));
        dirtyRef.current = true;
      }
      if (saved) drainQueue();
      else if (!pending.current) {
        setStaged((previous) => ({ ...previous, ...Object.fromEntries(queued.current) }));
        queued.current.clear();
      }
      return saved;
    })();
  };
  applyRef.current = apply;

  const execute = async (request: Pending): Promise<boolean> => {
    if (requestLock.current) return false;
    const priorVersion = current.current?.version;
    requestLock.current = true;
    pending.current = request;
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
        // The same persisted receipt resolves a lost response without duplicating the edit.
        result = await invokeOffice(request.operation, request.input, request.key);
      }
      // Once acknowledged, never retry the mutation merely because a later
      // inspect/download failed. It already has an immutable receipt.
      pending.current = undefined;
      if (request.operation === 'export') {
        if (!result.attachmentId) throw new Error('导出未返回可下载附件。');
        await downloadOfficeAttachment(result.attachmentId, result.name || source.name);
      } else {
        if (
          priorVersion !== undefined &&
          result.version > priorVersion &&
          ['transact', 'compose', 'confirm', 'updateoutline'].includes(request.operation)
        ) {
          undoVersions.current = [...undoVersions.current.slice(-49), priorVersion];
          redoVersions.current = [];
        }
        acknowledged.current = result;
        const view = result.result?.inspect
          ? result
          : await invokeOffice('inspect', { documentId: result.documentId });
        if (mounted.current) accept(view);
      }
      if (mounted.current) {
        setUncertain(false);
        setProposals(await listOfficeProposals(result.documentId).catch(() => proposals));
      }
      return true;
    } catch (reason) {
      if (!mounted.current) return false;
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
              ? reason.message
              : '操作失败，本地修改已保留。'
      );
      return false;
    } finally {
      requestLock.current = false;
      if (mounted.current) setBusy('');
    }
  };

  const run = async (operation: OfficeOperation, extra: Record<string, unknown> = {}) => {
    if (!document || conflict || requestLock.current || acknowledged.current)
      return Promise.resolve(false);
    if (pending.current) return execute(pending.current);
    if (dirty && operation !== 'transact') {
      const sourceBaseline = isSourceDocumentFormat(document.format)
        ? (stagedSourceBaseline.current ?? { version: document.version, digest: document.digest })
        : undefined;
      const saved = await execute({
        operation: 'transact',
        input: {
          documentId: document.documentId,
          commands: Object.values(staged).flat(),
          ...(sourceBaseline
            ? { baseVersion: sourceBaseline.version, baseDigest: sourceBaseline.digest }
            : {})
        },
        key: createClientRandomId()
      });
      if (!saved) return false;
    }
    // Export is pinned to the version actually inspected after saving. The
    // render's document may still hold the pre-save version in this async call.
    const baseline = current.current;
    if (!baseline || baseline.documentId !== document.documentId) return false;
    if (operation === 'transact') {
      const commands = [
        ...Object.values(draft.current.staged).flat(),
        ...((extra.commands as OfficeCommand[] | undefined) ?? [])
      ];
      if (!commands.length) return true;
      extra = { ...extra, commands };
    }
    const sourceBaseline = isSourceDocumentFormat(baseline.format)
      ? (stagedSourceBaseline.current ?? { version: baseline.version, digest: baseline.digest })
      : undefined;
    return execute({
      operation,
      input: {
        documentId: document.documentId,
        ...(operation === 'export' ? { targetVersion: baseline.version } : {}),
        ...extra,
        ...(operation === 'transact' && sourceBaseline
          ? { baseVersion: sourceBaseline.version, baseDigest: sourceBaseline.digest }
          : {})
      },
      key: createClientRandomId()
    });
  };
  const keepDraft = async () => {
    if (!document || requestLock.current || pending.current) return;
    setLoading(true);
    try {
      const view = await invokeOffice('inspect', { documentId: document.documentId });
      current.current = view;
      setDocument(view);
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
    if (dirty && !window.confirm('放弃未保存的本地修改并载入最新版？')) return;
    setLoading(true);
    try {
      if (document) {
        const view = await invokeOffice('inspect', { documentId: document.documentId });
        if (acknowledged.current && view.version < acknowledged.current.version)
          throw new Error('尚未读到保存版本');
        accept(view);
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
    draft.current = next;
    dirtyRef.current = Object.values(next.staged).some((commands) => commands.length > 0);
    setStaged(next.staged);
    setValues(next.values);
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
    const target = undoVersions.current.at(-1);
    const saved = await run('undo', target === undefined ? {} : { targetVersion: target });
    if (saved) {
      undoVersions.current.pop();
      redoVersions.current.push(before.version);
      refreshHistory((value) => value + 1);
    }
    return saved;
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
    const target = redoVersions.current.at(-1);
    const before = current.current;
    if (target === undefined || !before) return false;
    const saved = await run('undo', { targetVersion: target });
    if (saved) {
      redoVersions.current.pop();
      undoVersions.current.push(before.version);
      refreshHistory((value) => value + 1);
    }
    return saved;
  };

  return {
    document,
    staged,
    values,
    dirty,
    proposals,
    capabilities,
    loading,
    busy,
    error,
    conflict,
    uncertain,
    awaitingRefresh,
    stage,
    undo,
    redo,
    canUndo: dirty || Boolean(document && document.version >= 2),
    canRedo: draftFuture.current.length > 0 || redoVersions.current.length > 0,
    apply,
    run,
    refresh,
    discard,
    keepDraft,
    reload: () => setRetry((value) => value + 1),
    save: () => run('transact'),
    retryPending: () => (pending.current ? execute(pending.current) : Promise.resolve(false)),
    canLeave: () =>
      !requestLock.current &&
      ((!dirtyRef.current && !pending.current) ||
        window.confirm('文档有未保存或尚未确认的修改，仍然关闭？'))
  };
}
export type OfficeSession = ReturnType<typeof useOfficeSession>;
