import { StatusNotice } from '@keeco/components/basic/StatusNotice';
import { ChevronLeft, LockKeyhole, MessageSquare, X } from 'lucide-react';
import { z } from 'zod';
import { keePublicIdentity, keeTargetSchema } from '@keeco/contracts';
import { useQuery } from '@tanstack/react-query';
import { EnterpriseKeeHome, KeeConnections, type KeeHomeSource } from './KeeActivity';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { hasMobileNativeCarrier } from '@keeco/shared/api/mobileNativeTransport';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { ContentState } from '@keeco/components/basic/ContentState';
import { Button } from '@keeco/components/basic/Controls';
import { useAuth } from '@keeco/shared/auth';
import { useCompactViewport } from '../../shared/hooks/useCompactViewport';
import { OfficePreviewProvider } from '@keeco/plugins/documents/client/OfficePreview';
import SessionComposerAdapter from '../session/SessionComposerAdapter';
import { useSessionView } from '../session/useSessionView';
import { eventRecords, sessionRecords } from './homeRecords';
import { HomeOverview, HomeNav, homeViews, type HomeView } from './KeeHomeSections';
import { useHomeSources } from './useHomeSources';
import { KeeAvatar } from './KeeAvatar';
import { applicationCatalog } from '@keeco/shared/applications/catalog';
import './keeWorkspace.css';

import { apiCommand, apiGet } from '@keeco/shared/api';
import { adaptiveRefetchInterval } from '@keeco/shared/hooks/adaptiveRefetchInterval';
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
function KeeHeader({
  privateHome,
  children
}: {
  privateHome?: boolean;
  children?: React.ReactNode;
}) {
  return (
    <header className="kee-profile-header">
      <KeeAvatar className="kee-avatar" size={72} alt="Kee 的倾听头像" />
      <div className="kee-profile">
        <h1>{applicationCatalog.kee.name}</h1>
        <div className="kee-profile-meta">
          {privateHome && (
            <small className="kee-private">
              <LockKeyhole aria-hidden />
              仅你可见
            </small>
          )}
          <small>
            {new Intl.DateTimeFormat('zh-CN', {
              month: 'long',
              day: 'numeric',
              weekday: 'long'
            }).format(new Date())}
          </small>
        </div>
      </div>
      {children}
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

const keeHomeSourceRefetchInterval = adaptiveRefetchInterval({ activeMs: 6000, maxMs: 30_000 });

export default function KeeWorkspace() {
  const { user, status } = useAuth();
  const [params] = useSearchParams();
  const compact = useCompactViewport();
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
    refetchInterval: keeHomeSourceRefetchInterval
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
  const requested = params.get('view') ?? '';
  const view: HomeView = Object.hasOwn(homeViews, requested)
    ? (requested as HomeView)
    : params.has('step') || params.has('experience')
      ? 'memory'
      : 'overview';
  const memoryId = params.get('memory');
  const overview = view === 'overview' && !memoryId;
  const home = useRef<HTMLElement>(null);
  const section = memoryId ? 'memory-detail' : view;
  const previousSection = useRef(section);
  useLayoutEffect(() => {
    const previous = previousSection.current;
    previousSection.current = section;
    if (!compact || previous === section || !home.current) return;
    if (overview) {
      home.current
        .querySelector<HTMLElement>(`.kee-home-links a[href="/kee?view=${previous}"]`)
        ?.focus();
    } else {
      home.current.scrollTop = 0;
      home.current.querySelector<HTMLElement>('.kee-home-back')?.focus({ preventScroll: true });
    }
  }, [compact, overview, section]);
  const memory = memoryId ? sessions[sources.findIndex((s) => s.id === memoryId)] : undefined;
  const incomplete = !events.isSuccess || !chat.isSuccess || sessions.some((q) => !q.isSuccess);
  if (status === 'loading')
    return (
      <StatusNotice as="p" tone="loading" role="status">
        正在读取…
      </StatusNotice>
    );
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
  if (homeSource.isPending)
    return (
      <StatusNotice as="p" tone="loading" role="status">
        正在打开 Kee…
      </StatusNotice>
    );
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
    <main className="kee-home" ref={home}>
      <KeeHeader privateHome>
        {chat.isSuccess && (
          <KeeChat
            key={user.ownerId}
            sessionId={chat.data.companion?.sessionId ?? null}
            ownerId={user.ownerId}
          />
        )}
      </KeeHeader>
      {!compact && <HomeNav view={memoryId ? 'memory' : view} />}
      <div className="kee-shell">
        <div className="kee-home-content">
          {compact && !overview && (
            <Link className="kee-home-back" to={memoryId ? '/kee?view=memory' : '/kee'}>
              <ChevronLeft aria-hidden />
              {memoryId ? '返回记住的事' : '返回近况'}
            </Link>
          )}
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
            <StatusNotice as="p" tone="loading" role="status">
              正在读取工作记录…
            </StatusNotice>
          )}
          {view === 'activity' && !memoryId ? (
            <KeeConnections
              key={user.ownerId}
              scope={user.ownerId}
              events={events.isSuccess ? events.data.events : []}
              activity={events.isSuccess ? (events.data.activity ?? []) : []}
            />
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
              {!compact && <Link to="/kee?view=memory">返回记住的事</Link>}
            </section>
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
          {compact && overview && <HomeNav view="overview" list />}
        </div>
      </div>
    </main>
  );
}
