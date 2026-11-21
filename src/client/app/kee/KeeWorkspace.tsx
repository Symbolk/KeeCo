import { BookOpen, LockKeyhole, MessageSquare, X } from 'lucide-react';
import { z } from 'zod';
import { keePublicIdentity, keeTargetSchema } from '@keeco/contracts';
import { useQuery } from '@tanstack/react-query';
import { EnterpriseKeeHome, KeeConnections, type KeeHomeSource } from './KeeActivity';
import { OriginalPanorama } from './KeeExperience';
import { useEffect, useRef, useState } from 'react';
import { hasMobileNativeCarrier } from '@keeco/shared/api/mobileNativeTransport';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { ContentState } from '@keeco/components/basic/ContentState';
import { Button } from '@keeco/components/basic/Controls';
import { useAuth } from '@keeco/shared/auth';
import { OfficePreviewProvider } from '@keeco/plugins/builtin/office/client/OfficePreview';
import SessionComposerAdapter from '../session/SessionComposerAdapter';
import { useSessionView } from '../session/useSessionView';
import { eventRecords, sessionRecords } from './homeRecords';
import {
  HomeOverview,
  HomeNav,
  homeViews,
  type HomeView,
  SystemView,
  SystemNav
} from './KeeHomeSections';
import { keeDesign } from './keeDesign';
import { useHomeSources } from './useHomeSources';
import { KeeAvatar } from './KeeAvatar';
import { applicationCatalog } from '@keeco/shared/applications/catalog';
import './keeWorkspace.css';

import { apiCommand, apiGet } from '@keeco/shared/api';
import { ReadError } from './KeeSessionFeed';
function focusMessageInput(section: HTMLElement) {
  (
    section.querySelector<HTMLElement>('textarea[data-agent-composer-input]:enabled') ?? section
  ).focus({
    preventScroll: true
  });
}
function PrivateComposer({ sessionId, ownerId }: { sessionId: string | null; ownerId: string }) {
  const navigate = useNavigate();
  const scope = sessionId ? (`session:${sessionId}` as const) : (`companion:${ownerId}` as const);
  const open = (id: string) => void navigate('/session/' + encodeURIComponent(id));
  const session = useSessionView(
    sessionId,
    { scope, onCreated: open },
    {
      resolveTarget: async () =>
        (await apiCommand<{ companion: { sessionId: string } }>('/api/v1/personal-companion', {}))
          .companion.sessionId
    }
  );
  const locked =
    !!sessionId &&
    (session.state.session?.id !== sessionId ||
      session.state.connection === 'revoked' ||
      session.state.session.lifecycle === 'archived');
  useEffect(() => {
    const section = document.getElementById('kee-private-composer');
    if (!locked && section && section === document.activeElement) focusMessageInput(section);
  }, [locked]);
  return (
    <SessionComposerAdapter
      scope={scope}
      session={session}
      locked={locked}
      showStart={false}
      promptForModelSetup={false}
      onSubmitted={() => {
        if (sessionId) open(sessionId);
      }}
    />
  );
}
function KeeHeader({ children }: { children?: React.ReactNode }) {
  return (
    <header className="kee-profile-header">
      <KeeAvatar className="kee-avatar" size={72} alt="Kee 的倾听头像" />
      <div className="kee-profile">
        <h1>{applicationCatalog.kee.name}</h1>
        <div className="kee-profile-meta">
          {children ? (
            <small className="kee-private">
              <LockKeyhole aria-hidden />
              仅你可见
            </small>
          ) : null}
          <small>
            {new Intl.DateTimeFormat('zh-CN', {
              month: 'long',
              day: 'numeric',
              weekday: 'long'
            }).format(new Date())}
          </small>
        </div>
      </div>
      {children && <div className="kee-header-actions">{children}</div>}
    </header>
  );
}
function KeeChat({ sessionId, ownerId }: { sessionId: string | null; ownerId: string }) {
  const [open, setOpen] = useState(false);
  const [mounted, setMounted] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLElement>(null);
  const close = () => {
    setOpen(false);
    trigger.current?.focus();
  };
  useEffect(() => {
    if (open && panel.current) focusMessageInput(panel.current);
  }, [open]);
  return (
    <>
      <Button
        ref={trigger}
        className="kee-talk"
        type="primary"
        aria-expanded={open}
        aria-controls="kee-private-composer"
        onClick={() => {
          setMounted(true);
          setOpen(!open);
        }}
      >
        <MessageSquare aria-hidden />和 Kee 对话
      </Button>
      <section
        ref={panel}
        hidden={!open}
        className="kee-home-composer"
        id="kee-private-composer"
        aria-label="你和 Kee"
        tabIndex={-1}
        onKeyDown={(e) => {
          if (e.key === 'Escape' && !e.defaultPrevented) {
            e.preventDefault();
            close();
          }
        }}
      >
        <div className="kee-section-heading">
          <h2>你和 Kee</h2>
          <Button type="text" aria-label="收起对话" onClick={close}>
            <X aria-hidden />
          </Button>
        </div>
        {mounted && (
          <OfficePreviewProvider>
            <PrivateComposer sessionId={sessionId} ownerId={ownerId} />
          </OfficePreviewProvider>
        )}
      </section>
    </>
  );
}
function NativeKeeHome({ scope }: { scope: string }) {
  const key = 'kee.home-source.' + scope;
  const [source, setSource] = useState<KeeHomeSource | null>(() => {
    const saved = localStorage.getItem(key);
    if (!saved) return null;
    try {
      return z
        .object({
          identity: keePublicIdentity,
          target: keeTargetSchema,
          label: z.string().max(400)
        })
        .parse(JSON.parse(saved));
    } catch {
      return null;
    }
  });
  return (
    <KeeConnections
      native
      scope={scope}
      pinned={source}
      events={[]}
      activity={[]}
      onNativeSource={(next) => {
        if (next) localStorage.setItem(key, JSON.stringify(next));
        else localStorage.removeItem(key);
        setSource(next);
      }}
    />
  );
}

export default function KeeWorkspace() {
  const { user, status } = useAuth();
  const [params] = useSearchParams();
  const [pages, setPages] = useState<Record<string, number>>({});
  const enabled = user?.kind === 'local-owner' && !hasMobileNativeCarrier();
  const homeSource = useQuery({
    queryKey: ['kee-home-source', user?.ownerId],
    queryFn: ({ signal }) =>
      apiGet<{ source: KeeHomeSource | null }>('/api/v1/kee/home-source', { signal }),
    enabled,
    gcTime: 0,
    staleTime: 0,
    retry: false,
    refetchInterval: 6000
  });
  const { events, chat, sources, sessions } = useHomeSources(
    user?.ownerId ?? undefined,
    user?.tenantId,
    user?.id,
    enabled && homeSource.isSuccess && !homeSource.data.source,
    pages
  );
  const rows = eventRecords(events.isSuccess ? events.data.events : []);
  for (const [i, q] of sessions.entries())
    if (q.isSuccess) rows.push(...sessionRecords(sources[i]!, q.data));
  rows.sort((a, b) => (b.time ?? '').localeCompare(a.time ?? ''));
  const system = keeDesign.find((s) => s.id === params.get('system'));
  const requested = params.get('view') ?? '';
  const panorama = requested === 'panorama';
  const view: HomeView = Object.hasOwn(homeViews, requested)
    ? (requested as HomeView)
    : params.has('step') || params.has('experience')
      ? 'memory'
      : 'overview';
  const memoryId = params.get('memory');
  const memory = memoryId ? sessions[sources.findIndex((s) => s.id === memoryId)] : undefined;
  const incomplete = !events.isSuccess || !chat.isSuccess || sessions.some((q) => !q.isSuccess);
  if (status === 'loading') return <p role="status">正在读取…</p>;
  if (!user) return <ContentState title="请登录后查看 Kee" />;
  if (!enabled || !user.ownerId)
    return (
      <main className="kee-home">
        <KeeHeader />
        <div className="kee-shell">
          {user.kind === 'local-owner' ? (
            <NativeKeeHome key={user.ownerId ?? user.id} scope={user.ownerId ?? user.id} />
          ) : (
            <EnterpriseKeeHome scope={user.accountId ?? user.id} />
          )}
        </div>
      </main>
    );
  if (homeSource.isPending) return <p role="status">正在打开 Kee…</p>;
  if (homeSource.isError) return <ReadError retry={() => void homeSource.refetch()} />;
  if (homeSource.data.source)
    return (
      <main className="kee-home">
        <KeeHeader />
        <div className="kee-shell">
          <KeeConnections
            key={homeSource.data.source.identity}
            scope={user.ownerId}
            pinned={homeSource.data.source}
            activity={[]}
            events={[]}
          />
        </div>
      </main>
    );
  return (
    <main className="kee-home">
      <KeeHeader>
        <Link
          className="kee-design-link"
          to="/kee?view=panorama"
          aria-current={system || panorama ? 'page' : undefined}
        >
          <BookOpen aria-hidden />
          工作方式
        </Link>
        {chat.isSuccess && (
          <KeeChat
            key={user.ownerId}
            sessionId={chat.data.companion?.sessionId ?? null}
            ownerId={user.ownerId}
          />
        )}
      </KeeHeader>
      <HomeNav view={system || panorama ? undefined : memoryId ? 'memory' : view} />
      <div className="kee-shell">
        <div className="kee-home-content">
          {events.isError && <ReadError retry={() => void events.refetch()} />}
          {chat.isError && (
            <ContentState
              tone="error"
              title="暂时无法读取私人会话与转交事项"
              actions={<Button onClick={() => void chat.refetch()}>重新读取</Button>}
            />
          )}
          {sessions.map(
            (q, i) =>
              q.isError && (
                <ContentState
                  key={sources[i]!.id}
                  tone="error"
                  title={'暂时无法读取会话 · ' + sources[i]!.title}
                  actions={<Button onClick={() => void q.refetch()}>重新读取</Button>}
                />
              )
          )}
          {(events.isPending || chat.isPending || sessions.some((q) => q.isPending)) && (
            <p role="status">正在读取工作记录…</p>
          )}
          {(system || panorama) && <SystemNav selected={system?.id ?? 'panorama'} />}
          {view === 'activity' && !system && !panorama && !memoryId ? (
            <KeeConnections
              key={user.ownerId}
              scope={user.ownerId}
              events={events.isSuccess ? events.data.events : []}
              activity={events.isSuccess ? (events.data.activity ?? []) : []}
            />
          ) : panorama ? (
            <OriginalPanorama />
          ) : memoryId ? (
            <section>
              <h2>会话记忆</h2>
              {memory?.isSuccess && memory.data.memory?.text.trim() ? (
                <>
                  <p>版本 {memory.data.memory.revision}</p>
                  <p className="kee-memory-text">{memory.data.memory.text}</p>
                </>
              ) : (
                !incomplete && <p>当前没有可见的会话记忆。</p>
              )}
              <Link to="/kee?view=memory">返回记住的事</Link>
            </section>
          ) : system ? (
            <SystemView system={system} rows={rows} uncertain={incomplete} />
          ) : (
            <HomeOverview
              view={view}
              rows={rows}
              events={events.isSuccess ? events.data.events : []}
              uncertain={incomplete}
            />
          )}
          {sessions.map(
            (q, i) =>
              q.isSuccess &&
              q.data.more && (
                <Button
                  key={sources[i]!.id}
                  onClick={() =>
                    setPages((p) => ({ ...p, [sources[i]!.id]: (p[sources[i]!.id] ?? 1) + 1 }))
                  }
                >
                  读取「{sources[i]!.title}」更早的会话记录
                </Button>
              )
          )}
        </div>
      </div>
    </main>
  );
}
