import { useAuth } from '../auth';
import { useContext, useEffect, useLayoutEffect, useMemo, useState, type ReactNode } from 'react';
import { invokeOffice } from '../api/office';
import { createClientCorrelationToken } from '../api/idempotency';
import { EditorDraftScope, readEditorDraft } from './editorDraftStorage';
import { OfficeSessionContext, type OfficeSessionRegistry } from './officeSessionContext';
import {
  useOfficeSessionController,
  type OfficeRecoveryDraft,
  type OfficeSession,
  type OfficeSource
} from './useOfficeSession';

interface Entry {
  source: OfficeSource;
  legacyScope?: string;
  session?: OfficeSession;
  views: number;
}
class Registry implements OfficeSessionRegistry {
  readonly entries = new Map<string, Entry>();
  private readonly listeners = new Set<() => void>();
  private readonly aliases = new Map<string, Promise<string>>();
  private readonly openKeys = new Map<string, string>();
  private active = true;
  private generation = 0;
  constructor(
    readonly scope: string,
    private readonly changed: () => void
  ) {}
  activate() {
    this.active = true;
  }
  dispose() {
    this.active = false;
    this.generation++;
    this.aliases.clear();
  }
  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };
  private notify() {
    for (const listener of this.listeners) listener();
  }
  get = (id: string) => this.entries.get(id)?.session;
  publish(id: string, session: OfficeSession) {
    const entry = this.entries.get(id);
    if (!entry || !this.active) return;
    entry.session = session;
    this.notify();
  }
  viewCount = (id: string) => this.entries.get(id)?.views ?? 0;
  retainView(id: string) {
    const entry = this.entries.get(id);
    if (!entry) throw Error('文档会话尚未恢复。');
    entry.views++;
    this.notify();
    let released = false;
    return () => {
      if (released) return;
      released = true;
      entry.views--;
      this.notify();
    };
  }
  preparer(id: string) {
    if (!this.entries.has(id)) return undefined;
    return (references: Parameters<OfficeSession['captureRequest']>[0]) => {
      const session = this.get(id);
      if (!session || session.loading) throw Error('正在恢复文档及其草稿，请稍后重新发送。');
      return session.captureRequest(references);
    };
  }
  async acquire(source: OfficeSource, legacyScope?: string) {
    const generation = this.generation;
    let id = source.documentId;
    if (!id && source.attachmentId) {
      const attachmentId = source.attachmentId;
      let opening = this.aliases.get(attachmentId);
      if (!opening) {
        const key = this.openKeys.get(attachmentId) ?? createClientCorrelationToken();
        this.openKeys.set(attachmentId, key);
        opening = invokeOffice('open', { attachmentId }, key).then((view) => {
          if (!view.documentId) throw Error('文件未返回权威文档身份。');
          return view.documentId;
        });
        this.aliases.set(attachmentId, opening);
        void opening.catch(() => {
          if (this.aliases.get(attachmentId) === opening) this.aliases.delete(attachmentId);
        });
      }
      id = await opening;
    }
    if (!this.active || generation !== this.generation)
      throw Error('账号已变化，原文档会话已隔离。');
    if (!id) throw Error('请选择要打开的文件。');
    const existing = this.entries.get(id);
    if (existing) {
      // A live cache shares editing state, never the authority to reopen it.
      const proof = await invokeOffice('inspect', { documentId: id });
      if (!this.active || generation !== this.generation)
        throw Error('账号已变化，原文档会话已隔离。');
      if (proof.documentId !== id) throw Error('文档身份无法核对，未打开缓存内容。');
      await existing.session?.refresh();
    }
    if (legacyScope && legacyScope !== existing?.legacyScope && legacyScope !== this.scope) {
      const legacy = readEditorDraft<OfficeRecoveryDraft>(legacyScope, `office:${id}`);
      const primary = readEditorDraft<OfficeRecoveryDraft>(this.scope, `office:${id}`);
      const hasLegacyDraft =
        legacy &&
        (legacy.pending ||
          legacy.acknowledged ||
          Object.values(legacy.draft?.staged ?? {}).some((commands) => commands.length));
      if (hasLegacyDraft && primary && !primary.recoveryOrigins?.includes(legacyScope))
        throw Error(
          '此入口还有另一份旧的本地草稿，恢复记录已保留。需要先核对两份草稿，暂不能自动合并。'
        );
    }
    if (!existing) {
      this.entries.set(id, {
        source: { documentId: id, name: source.name },
        ...(legacyScope && legacyScope !== this.scope ? { legacyScope } : {}),
        views: 0
      });
      this.changed();
    }
    return id;
  }
}

/** The provider survives view/tab closure; only an account change releases controllers. */
export function OfficeSessionsProvider({
  scope,
  children
}: {
  scope?: string;
  children: ReactNode;
}) {
  const [, changed] = useState(0);
  const registry = useMemo(
    () => (scope ? new Registry(scope, () => changed((value) => value + 1)) : null),
    [scope]
  );
  useLayoutEffect(() => {
    registry?.activate();
    return () => registry?.dispose();
  }, [registry]);
  return (
    <OfficeSessionContext.Provider value={registry}>
      {registry ? (
        <EditorDraftScope.Provider value={registry.scope}>
          {[...registry.entries].map(([id, entry]) => (
            <Controller key={`${registry.scope}:${id}`} id={id} entry={entry} registry={registry} />
          ))}
        </EditorDraftScope.Provider>
      ) : null}
      {children}
    </OfficeSessionContext.Provider>
  );
}
function Controller({ id, entry, registry }: { id: string; entry: Entry; registry: Registry }) {
  const session = useOfficeSessionController(
    entry.source,
    entry.legacyScope ? { legacyScope: entry.legacyScope } : {}
  );
  useLayoutEffect(() => {
    registry.publish(id, session);
  }, [registry, id, session]);
  return null;
}
export function AccountOfficeSessions({ children }: { children: ReactNode }) {
  const { user } = useAuth();
  const scope = user?.accountId ? `account:${user.accountId}` : undefined;
  return (
    <OfficeSessionsProvider key={scope ?? 'account-unavailable'} scope={scope}>
      {children}
    </OfficeSessionsProvider>
  );
}

/** Restored references can reopen their backing controller without opening a view. */
export function useOfficeReferenceSessions(sources: readonly OfficeSource[]) {
  const registry = useContext(OfficeSessionContext);
  const legacyScope = useContext(EditorDraftScope);
  useEffect(() => {
    if (!registry) return;
    for (const source of sources) void registry.acquire(source, legacyScope).catch(() => undefined);
  }, [registry, sources, legacyScope]);
}
