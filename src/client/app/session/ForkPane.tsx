import { StatusNotice } from '@keeco/components/basic/StatusNotice';
import { useSessionApi } from './SessionAccess';
import { interfaceCopy, useInterfaceLanguage } from '@keeco/shared/interfaceCopy';
import { interfaceLocale } from '@keeco/shared/interfaceLocale';
import { TextInput } from '@keeco/components/basic/TextFields';
import { ApiError } from '@keeco/shared/api';
import { useAuth } from '@keeco/shared/auth';
import { Select as AntSelect, Button as TextButton } from '@keeco/components/basic';
import { useEffect, useRef, useState } from 'react';
import type { SessionBranchView } from './sessionApi';

type Request = Parameters<typeof import('./sessionApi').forkSession>[1];
/** Explicit context selection; retries retain the same server credential. */
export default function ForkPane({
  sessionId,
  throughSeq,
  onCreated,
  onOpen,
  role
}: {
  sessionId: string;
  throughSeq: number;
  onCreated: (id: string) => void;
  onOpen?: (id: string) => void;
  /** Server enforces the adoption right regardless; this only shapes the UI. */
  role?: string | null;
}) {
  const {
    adoptSessionBranch,
    createSessionDraft,
    forkSession,
    listSessionBranches,
    listSessionSnapshots
  } = useSessionApi();

  const interfaceLanguage = useInterfaceLanguage();
  void interfaceLanguage;
  const { user } = useAuth();
  const storageKey = `keeco.session.fork.${user?.tenantId}:${user?.id}:${sessionId}`;
  const active = useRef(storageKey);
  active.current = storageKey;
  const pending = useRef<Request | null>(null);
  const lock = useRef(false);
  const [snapshots, setSnapshots] = useState<
    Awaited<ReturnType<typeof listSessionSnapshots>>['snapshots']
  >([]);
  const [contextRef, setContextRef] = useState('');
  const [title, setTitle] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  // Branch lineage (G3): what this session's forks offer for adoption. The
  // list is context for the creation pane — a failed read never blocks fork
  // creation, so it fails silent and simply shows nothing to adopt.
  const [branches, setBranches] = useState<SessionBranchView[]>([]);
  const [adoptingId, setAdoptingId] = useState<string>();
  const [adoptedId, setAdoptedId] = useState<string>();
  const [adoptError, setAdoptError] = useState<string>();
  const canAdopt = role === 'owner' || role === 'editor';
  useEffect(() => {
    let closed = false;
    pending.current = null;
    setTitle('');
    setContextRef('');
    setError(undefined);
    setSnapshots([]);
    try {
      const raw = window.sessionStorage.getItem(storageKey);
      const saved: unknown = raw ? JSON.parse(raw) : null;
      if (
        saved &&
        typeof saved === 'object' &&
        'creationToken' in saved &&
        typeof saved.creationToken === 'string' &&
        'throughSeq' in saved &&
        Number.isSafeInteger(saved.throughSeq)
      ) {
        pending.current = saved as Request;
        setTitle(pending.current.title ?? '');
        setContextRef(pending.current.contextRef ?? '');
        setError('上次创建结果待确认，重试会保留原边界和上下文。');
      }
    } catch {
      /* Cached content never grants authority. */
    }
    void listSessionSnapshots(sessionId)
      .then((value) => {
        if (!closed) setSnapshots(value.snapshots);
      })
      .catch(() => {
        if (!closed) setError('无法读取上下文快照，请稍后重试。');
      });
    return () => {
      closed = true;
    };
  }, [sessionId, storageKey]);
  useEffect(() => {
    let closed = false;
    setBranches([]);
    setAdoptedId(undefined);
    setAdoptError(undefined);
    void listSessionBranches(sessionId)
      .then((value) => {
        if (!closed) setBranches(value.branches);
      })
      .catch(() => undefined);
    return () => {
      closed = true;
    };
  }, [sessionId]);
  const adopt = async (forkSessionId: string) => {
    setAdoptingId(forkSessionId);
    setAdoptError(undefined);
    try {
      await adoptSessionBranch(sessionId, forkSessionId);
      // The decision lands as one timeline fact on THIS session; the branch
      // itself stays where it is (adoption copies nothing).
      setAdoptedId(forkSessionId);
    } catch (cause) {
      setAdoptError(cause instanceof Error ? cause.message : '采纳未完成，请重试。');
    } finally {
      setAdoptingId(undefined);
    }
  };
  const create = async () => {
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    setError(undefined);
    try {
      const body = pending.current ?? {
        creationToken: (await createSessionDraft()).submissionToken,
        throughSeq,
        ...(title.trim() ? { title: title.trim() } : {}),
        ...(contextRef ? { contextRef } : {})
      };
      if (active.current !== storageKey) return;
      pending.current = body;
      try {
        window.sessionStorage.setItem(storageKey, JSON.stringify(body));
      } catch {
        /* In-memory retry still works. */
      }
      const result = await forkSession(sessionId, body);
      try {
        window.sessionStorage.removeItem(storageKey);
      } catch {
        /* Acknowledgement is authoritative. */
      }
      if (active.current === storageKey) {
        pending.current = null;
        onCreated(result.forkSessionId);
      }
    } catch (cause) {
      if (active.current !== storageKey) return;
      // A definitive refusal leaves no fork; network errors retain the intent.
      if (cause instanceof ApiError && [400, 403, 404, 410].includes(cause.status)) {
        pending.current = null;
        try {
          window.sessionStorage.removeItem(storageKey);
        } catch {
          /* best effort */
        }
      }
      setError(cause instanceof Error ? cause.message : '创建结果待确认，可重试原配置。');
    } finally {
      lock.current = false;
      if (active.current === storageKey) setBusy(false);
    }
  };
  return (
    <section className="sess-goal-pane" aria-label={interfaceCopy('会话分支')}>
      <h3>{interfaceCopy('建立分支')}</h3>
      <p>{interfaceCopy('选择要带入的上下文。队列、授权和正在执行的任务不会复制。')}</p>
      <label>
        {interfaceCopy('名称')}
        <TextInput
          value={title}
          maxLength={200}
          disabled={busy || Boolean(pending.current)}
          onChange={(event) => setTitle(event.target.value)}
        />
      </label>
      <label>
        {interfaceCopy('上下文')}
        <AntSelect
          aria-label={interfaceCopy('上下文')}
          value={String(contextRef)}
          disabled={busy || Boolean(pending.current)}
          onChange={(selectedValue) => setContextRef(selectedValue)}
          options={[
            { value: '', label: <>{interfaceCopy('不带入上下文')}</> },
            ...snapshots
              .filter((snapshot) => snapshot.throughSeq <= throughSeq)
              .map((snapshot) => ({
                value: String(snapshot.reference),
                label: (
                  <>
                    {interfaceCopy('执行快照 · ')}
                    {snapshot.sectionCount}
                    {interfaceCopy(' 段 · # ')}
                    {snapshot.throughSeq}
                  </>
                )
              }))
          ]}
        />
      </label>
      {error ? (
        <StatusNotice as="p" tone="error" role="alert">
          {error}
        </StatusNotice>
      ) : null}
      <TextButton
        autoInsertSpace={false}
        htmlType="button"
        disabled={busy}
        onClick={() => void create()}
        type="primary"
      >
        {busy
          ? interfaceCopy('创建中…')
          : pending.current
            ? interfaceCopy('重试原配置')
            : interfaceCopy('建立分支')}
      </TextButton>
      {branches.length ? (
        <div className="sess-branch-list">
          <h4>{interfaceCopy('已有分支')}</h4>
          <ul>
            {branches.map((branch) => (
              <li key={branch.sessionId} data-lifecycle={branch.lifecycle}>
                <div className="sess-branch-main">
                  {onOpen ? (
                    <TextButton
                      autoInsertSpace={false}
                      htmlType="button"
                      className="sess-branch-open"
                      onClick={() => onOpen(branch.sessionId)}
                      type="text"
                    >
                      {branch.title}
                    </TextButton>
                  ) : (
                    <span>{branch.title}</span>
                  )}
                  <span className="sess-muted">
                    {interfaceCopy('边界 #')}
                    {branch.throughSeq} ·{' '}
                    {new Date(branch.updatedAt).toLocaleString(interfaceLocale())}
                  </span>
                </div>
                {adoptedId === branch.sessionId ? (
                  <StatusNotice as="span" tone="info" className="sess-notice">
                    {interfaceCopy('已采纳')}
                  </StatusNotice>
                ) : canAdopt ? (
                  <TextButton
                    autoInsertSpace={false}
                    htmlType="button"
                    className="sess-chip-button"
                    disabled={adoptingId === branch.sessionId}
                    onClick={() => void adopt(branch.sessionId)}
                    type="text"
                  >
                    {adoptingId === branch.sessionId
                      ? interfaceCopy('采纳中…')
                      : interfaceCopy('采纳')}
                  </TextButton>
                ) : null}
              </li>
            ))}
          </ul>
          <p className="sess-muted">{interfaceCopy('采纳不会合并分支内容；原分支保留。')}</p>
        </div>
      ) : null}
      {adoptError ? (
        <StatusNotice as="p" tone="error" role="alert">
          {adoptError}
        </StatusNotice>
      ) : null}
    </section>
  );
}
