import { Context, Service } from '@keeco/cordis';
import {
  Component,
  Suspense,
  lazy,
  useEffect,
  useState,
  useSyncExternalStore,
  type ReactNode
} from 'react';
import { useAuth } from '@keeco/shared/auth';
import { apiGet, apiCommand } from '@keeco/shared/api/client';
import { Link, useNavigate, useLocation } from 'react-router-dom';
import { queueAgendaRecording, type AgendaRecordingRequest } from './recording-request';
import type { AgendaHandoffProps } from './handoff';
import type { AgendaEventCardProps } from './card';
import { Button } from '@keeco/components/basic';
import { CalendarClock } from 'lucide-react';
import { SidebarLink } from '@keeco/components/advanced/SidebarNavigation';
import './agenda.css';

declare module '@keeco/cordis' {
  interface Context {
    meetingAgendaUI: AgendaUIRegistry;
  }
}
export class AgendaUIRegistry extends Service {
  active = false;
  private listeners = new Set<() => void>();
  constructor(ctx: Context) {
    super(ctx, 'meetingAgendaUI');
  }
  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };
  snapshot = () => this.active;
  setActive(active: boolean) {
    this.active = active;
    for (const listener of this.listeners) listener();
  }
  assertActive() {
    if (!this.active) throw new Error('日程插件已停用。');
  }
}
export async function createMeetingAgendaUI() {
  const ctx = new Context();
  const registry = new AgendaUIRegistry(ctx);
  const fiber = ctx.plugin({
    name: 'keeco-meeting-agenda-ui',
    inject: ['meetingAgendaUI'],
    apply(owner: Context) {
      owner.effect(() => {
        registry.setActive(true);
        return () => registry.setActive(false);
      });
    }
  });
  await fiber;
  return { version: '0.1.0', registry, dispose: () => fiber.dispose() };
}
function useAgendaUnavailable() {
  const { user } = useAuth();
  return user?.unavailableFeatures?.includes('meetingAgenda') === true;
}

function useStartAgendaRecording() {
  const { user } = useAuth();
  const navigate = useNavigate();
  return (sessionId: string, request: AgendaRecordingRequest) => {
    if (!user?.accountId) throw new Error('请重新打开日程。');
    queueAgendaRecording(user.accountId, sessionId, request);
    void navigate(`/session/${encodeURIComponent(sessionId)}?meeting=1`);
  };
}
let runtime: ReturnType<typeof createMeetingAgendaUI> | undefined;
const HomeCard = lazy(async () => {
  const owner = await (runtime ??= createMeetingAgendaUI());
  const { AgendaEventCard } = await import('./card');
  return {
    default: function BoundCard(props: AgendaEventCardProps) {
      const active = useSyncExternalStore(owner.registry.subscribe, owner.registry.snapshot);
      const startRecording = useStartAgendaRecording();
      return (
        <AgendaEventCard
          {...props}
          onRecord={props.meetingSession ? startRecording : undefined}
          busy={props.busy || !active}
          assertActive={() => owner.registry.assertActive()}
        />
      );
    }
  };
});
export function MeetingAgendaCard(props: AgendaEventCardProps) {
  const unavailable = useAgendaUnavailable();
  if (unavailable) return null;
  return (
    <AgendaBoundary>
      <Suspense fallback={<p role="status">正在加载日程…</p>}>
        <HomeCard {...props} />
      </Suspense>
    </AgendaBoundary>
  );
}
type HomeInvitationProps = { open: boolean; onClose: () => void; onSaved: () => void };
const HomeInvitation = lazy(async () => {
  const owner = await (runtime ??= createMeetingAgendaUI());
  const { InvitationDialog } = await import('./invitation');
  return {
    default: function BoundInvitation(props: HomeInvitationProps) {
      return <InvitationDialog {...props} assertActive={() => owner.registry.assertActive()} />;
    }
  };
});
export function MeetingAgendaInvitation(props: HomeInvitationProps) {
  const unavailable = useAgendaUnavailable();
  if (unavailable) return null;
  return (
    <AgendaBoundary>
      <Suspense fallback={<p role="status">正在加载日程…</p>}>
        <HomeInvitation {...props} />
      </Suspense>
    </AgendaBoundary>
  );
}
const Page = lazy(async () => {
  const owner = await (runtime ??= createMeetingAgendaUI());
  const { default: AgendaPage } = await import('./page');
  return {
    default: function BoundPage() {
      const active = useSyncExternalStore(owner.registry.subscribe, owner.registry.snapshot);
      const { user } = useAuth();
      const navigate = useNavigate();
      const startRecording = useStartAgendaRecording();
      const focusEventId =
        new URLSearchParams(useLocation().search).get('agendaEvent') ?? undefined;
      if (!active) return <p role="status">日程插件已停用。</p>;
      if (!user?.accountId) return <p role="status">正在读取账号…</p>;
      return (
        <AgendaPage
          embedded
          onRecord={startRecording}
          focusEventId={focusEventId}
          key={user.accountId}
          assertActive={() => owner.registry.assertActive()}
          onOpenSession={(id) => {
            void navigate(`/session/${encodeURIComponent(id)}?meeting=1`);
          }}
        />
      );
    }
  };
});
class AgendaBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  render() {
    return this.state.failed ? (
      <p role="alert">
        日程插件加载失败。<Link to="/session">返回会话</Link>
      </p>
    ) : (
      this.props.children
    );
  }
}
/** The host mounts the plugin's surface, never implements its page or meeting cards. */
export function MeetingAgendaProjectSurface() {
  const unavailable = useAgendaUnavailable();
  if (unavailable) return null;
  return (
    <AgendaBoundary>
      <Suspense fallback={<p role="status">正在加载日程…</p>}>
        <Page />
      </Suspense>
    </AgendaBoundary>
  );
}
/** Entry point only: project identity is allocated and authorized by the native service. */
export function MeetingAgendaSurface() {
  const { user } = useAuth();
  const unavailable = useAgendaUnavailable();
  const navigate = useNavigate();
  const search = new URLSearchParams(useLocation().search);
  const eventId = search.get('event');
  const sourceTab = search.get('tab') === 'sources';
  const [error, setError] = useState('');
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (!user?.accountId || unavailable) return;
    let current = true;
    void (async () => {
      const owner = await (runtime ??= createMeetingAgendaUI());
      owner.registry.assertActive();
      const result = await apiCommand<{ projectId: string }>('/api/v1/meeting-agenda', {
        action: 'open-project'
      });
      if (!current) return;
      owner.registry.assertActive();
      window.dispatchEvent(new Event('keeco-projects-changed'));
      void navigate(
        `/session?project=${encodeURIComponent(result.projectId)}${eventId ? `&agendaEvent=${encodeURIComponent(eventId)}` : ''}${sourceTab ? '&tab=sources' : ''}`,
        { replace: true }
      );
    })().catch((cause) => {
      if (current) setError(cause instanceof Error ? cause.message : '无法打开日程。');
    });
    return () => {
      current = false;
    };
  }, [user?.accountId, navigate, attempt, eventId, sourceTab, unavailable]);
  if (unavailable) return <p role="status">当前设备不支持日程。</p>;
  return error ? (
    <div role="alert">
      {error}
      <Button
        onClick={() => {
          setError('');
          setAttempt((value) => value + 1);
        }}
      >
        重试
      </Button>
    </div>
  ) : (
    <p role="status">正在打开日程…</p>
  );
}

/** The plugin chooses its project contribution by authoritative ID, never by display name. */
export function useMeetingAgendaProject(projectId: string | null, accountId?: string) {
  const unavailable = useAgendaUnavailable();
  const [binding, setBinding] = useState<{ accountId: string; projectId: string }>();
  const [revision, setRevision] = useState(0);
  useEffect(() => {
    const changed = () => setRevision((value) => value + 1);
    window.addEventListener('keeco-projects-changed', changed);
    return () => window.removeEventListener('keeco-projects-changed', changed);
  }, []);
  useEffect(() => {
    if (!projectId || !accountId || unavailable) return;
    let current = true;
    void apiGet<{ projectId: string | null }>('/api/v1/meeting-agenda/project')
      .then((result) => {
        if (current)
          setBinding(result.projectId ? { accountId, projectId: result.projectId } : undefined);
      })
      .catch(() => {
        if (current) setBinding(undefined);
      });
    return () => {
      current = false;
    };
  }, [projectId, accountId, revision, unavailable]);
  return !unavailable && binding?.accountId === accountId && binding?.projectId === projectId
    ? { key: 'agenda', label: '日程', content: <MeetingAgendaProjectSurface /> }
    : undefined;
}
const Handoff = lazy(async () => {
  const owner = await (runtime ??= createMeetingAgendaUI());
  const { default: View } = await import('./handoff');
  return {
    default: function BoundHandoff(props: Omit<AgendaHandoffProps, 'assertActive'>) {
      const active = useSyncExternalStore(owner.registry.subscribe, owner.registry.snapshot);
      if (!active) return null;
      return <View {...props} assertActive={() => owner.registry.assertActive()} />;
    }
  };
});
export function MeetingAgendaHandoff(props: Omit<AgendaHandoffProps, 'assertActive'>) {
  const unavailable = useAgendaUnavailable();
  if (unavailable) return null;
  return (
    <AgendaBoundary>
      <Suspense fallback={null}>
        <Handoff key={`${props.accountId}:${props.sessionId}`} {...props} />
      </Suspense>
    </AgendaBoundary>
  );
}
export function MeetingAgendaNavigation() {
  const { user } = useAuth();
  const unavailable = useAgendaUnavailable();
  const accountId = user?.accountId;
  const [availableFor, setAvailableFor] = useState<string>();
  const [revision, setRevision] = useState(0);
  useEffect(() => {
    const changed = () => setRevision((value) => value + 1);
    window.addEventListener('keeco-projects-changed', changed);
    return () => window.removeEventListener('keeco-projects-changed', changed);
  }, []);
  useEffect(() => {
    if (!accountId || unavailable) return;
    let active = true;
    void Promise.all([
      apiGet<{ available: boolean }>('/api/v1/meeting-agenda/capability'),
      apiGet<{ projectId: string | null }>('/api/v1/meeting-agenda/project')
    ])
      .then(([result, binding]) => {
        if (active) setAvailableFor(result.available && !binding.projectId ? accountId : undefined);
      })
      .catch(() => {
        if (active) setAvailableFor(undefined);
      });
    return () => {
      active = false;
    };
  }, [accountId, revision, unavailable]);
  if (unavailable || !accountId || availableFor !== accountId) return null;
  return (
    <SidebarLink kind="shortcut" to="/session/agenda">
      <CalendarClock size={15} aria-hidden />
      日程
    </SidebarLink>
  );
}

if (import.meta.hot)
  import.meta.hot.dispose(() => {
    void runtime?.then((owner) => owner.dispose()).catch(() => {});
    runtime = undefined;
  });

const HomeCalendarConnection = lazy(async () => {
  const owner = await (runtime ??= createMeetingAgendaUI());
  const { CalendarConnectionDialog } = await import('./calendar-connection');
  return {
    default: function BoundCalendarConnection(props: {
      open: boolean;
      onClose: () => void;
      onConnected: () => Promise<void>;
    }) {
      return (
        <CalendarConnectionDialog {...props} assertActive={() => owner.registry.assertActive()} />
      );
    }
  };
});
export function MeetingAgendaConnection(props: {
  open: boolean;
  onClose: () => void;
  onConnected: () => Promise<void>;
}) {
  const unavailable = useAgendaUnavailable();
  if (unavailable) return <p role="alert">日程插件已停用。</p>;
  return (
    <AgendaBoundary>
      <Suspense fallback={<p role="status">正在读取日历连接…</p>}>
        <HomeCalendarConnection {...props} />
      </Suspense>
    </AgendaBoundary>
  );
}
