import { useEffect, useRef } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useNavigate } from 'react-router-dom';
import { Button } from '@keeco/components/basic';
import { appStoreApi, type AppStoreInstallationDetail } from '@keeco/shared/api/appStore';
import { interfaceCopy } from '@keeco/shared/interfaceCopy';
import { agentMentionNavigationState } from '../agentLaunchNavigation';
import { AppStoreSystemCalendarAccess } from '@keeco/plugins/builtin/meeting-agenda/client/AppStoreSystemCalendarAccess';

const copy = (value: string) => interfaceCopy(value);
const sessionCapacity = { maxSkills: 8, allowAgent: true } as const;
type Command = 'open' | 'session';
const usable = (detail?: AppStoreInstallationDetail) =>
  !!detail &&
  !['disabled', 'uninstalling', 'uninstalled'].includes(detail.installation.desiredState) &&
  !['disabled', 'uninstalling', 'uninstalled'].includes(detail.installation.realizationState) &&
  detail.installation.admissionOpen !== false;
const installationFence = (detail?: AppStoreInstallationDetail) =>
  JSON.stringify([
    detail?.installation.id,
    detail?.installation.owner,
    detail?.installation.controlRevision,
    detail?.installation.effectiveRevisionId,
    detail?.installation.desiredState,
    detail?.installation.realizationState,
    detail?.installation.admissionOpen,
    detail?.effective?.revision.id,
    detail?.effective?.plan.id
  ]);
interface Props {
  installationId: string;
  itemName: string;
  queryScope: string[];
  unavailable?: boolean;
  compact?: boolean;
}

/** Only canonical same-origin absolute paths may be handed to the client router. */
export function safeAppStoreOpenPath(value: unknown, base: string): string | null {
  if (typeof value !== 'string' || !value.startsWith('/') || value.startsWith('//')) return null;
  const forbidden = (text: string) =>
    Array.from(text).some((character) => {
      const code = character.charCodeAt(0);
      return (
        character === '\\' ||
        code < 32 ||
        (code >= 127 && code <= 159) ||
        code === 8232 ||
        code === 8233
      );
    });
  if (forbidden(value)) return null;
  try {
    const decoded = decodeURIComponent(value);
    if (
      forbidden(decoded) ||
      decoded.startsWith('//') ||
      /%(?:25)*(?:0[0-9a-f]|1[0-9a-f]|7f|5c|2f)/i.test(decoded)
    )
      return null;
    const source = new URL(base);
    const target = new URL(value, source);
    if (
      target.origin !== source.origin ||
      target.protocol !== source.protocol ||
      target.host !== source.host ||
      target.username ||
      target.password
    )
      return null;
    return `${target.pathname}${target.search}${target.hash}` === value ? value : null;
  } catch {
    return null;
  }
}

export function AppStoreOpenActions(props: Props) {
  // A different owner, installation or unavailable state invalidates any in-flight handoff.
  return (
    <InstallationOpenAction
      key={JSON.stringify([props.queryScope, props.installationId, !!props.unavailable])}
      {...props}
    />
  );
}
function InstallationOpenAction({
  installationId,
  itemName,
  queryScope,
  unavailable,
  compact
}: Props) {
  const navigate = useNavigate();
  const client = useQueryClient();
  const live = useRef(true);
  const running = useRef(false);
  useEffect(() => {
    live.current = true;
    return () => {
      live.current = false;
    };
  }, []);
  const queryKey = [...queryScope, 'installation', installationId, sessionCapacity];
  const state = useQuery({
    queryKey,
    queryFn: ({ signal }) => appStoreApi.installation(installationId, signal, sessionCapacity),
    enabled: !!installationId && !unavailable,
    retry: false,
    refetchInterval: (query) =>
      query.state.status !== 'error' &&
      ['pending', 'preparing'].includes(query.state.data?.operation.phase ?? '')
        ? 500
        : false
  });
  const readable = !unavailable && !state.error && usable(state.data);
  const openAllowed = readable && state.data?.actions?.openAvailable === true;
  const sessionAllowed = readable && state.data?.actions?.useInSessionAvailable === true;
  const calendarAllowed = readable && state.data?.actions?.systemCalendarAvailable === true;
  const allowed = (command: Command) => (command === 'session' ? sessionAllowed : openAllowed);
  const canHandoff = (command: Command, fence: string) => {
    // Read the cache itself: a mutation may settle before React renders a newer query result.
    const latest = client.getQueryState<AppStoreInstallationDetail>(queryKey);
    return (
      live.current &&
      !unavailable &&
      latest?.status === 'success' &&
      latest.fetchStatus === 'idle' &&
      usable(latest.data) &&
      installationFence(latest.data) === fence &&
      (command === 'session'
        ? latest.data?.actions?.useInSessionAvailable === true
        : latest.data?.actions?.openAvailable === true)
    );
  };
  const action = useMutation({
    mutationFn: async (command: Command) => {
      try {
        const fence = installationFence(state.data);
        if (!allowed(command) || !canHandoff(command, fence))
          throw new Error(copy('请刷新应用状态后重试。'));
        if (command === 'session') {
          const result = await appStoreApi.sessionSelection(installationId, sessionCapacity);
          if (!canHandoff(command, fence))
            throw new Error(copy('安装状态已变化，请重新选择操作。'));
          if (result.agentId) {
            if (result.agentInstallationId !== installationId || result.skills.length)
              throw new Error(copy('智能体安装绑定已变化，请刷新后重试。'));
            return {
              kind: 'session' as const,
              state: agentMentionNavigationState({
                id: result.agentId,
                installationId: result.agentInstallationId,
                ...(result.agentInstallationRevisionId
                  ? { installationRevisionId: result.agentInstallationRevisionId }
                  : {}),
                name: itemName
              }),
              fence
            };
          }
          if (
            result.agentInstallationId !== undefined ||
            result.skills.length === 0 ||
            result.skills.length > sessionCapacity.maxSkills ||
            result.skills.some((skill) => skill.storeInstallationId !== installationId)
          )
            throw new Error(copy('技能安装绑定已变化，请刷新后重试。'));
          return {
            kind: 'session' as const,
            state: { launchSkills: result.skills.map((skill) => ({ ...skill, name: itemName })) },
            fence
          };
        }
        const result = await appStoreApi.open(installationId);
        if (!canHandoff(command, fence)) throw new Error(copy('安装状态已变化，请重新选择操作。'));
        const path = safeAppStoreOpenPath(result.path, window.location.href);
        if (!path) throw new Error(copy('应用返回了无效入口，请刷新后重试。'));
        return { kind: 'open' as const, path, fence };
      } finally {
        running.current = false;
      }
    },
    onSuccess: (result) => {
      if (!canHandoff(result.kind, result.fence)) return;
      if (result.kind === 'session') void navigate('/session', { state: result.state });
      else void navigate(result.path);
    }
  });
  const launch = (command: Command) => {
    if (running.current || !allowed(command) || state.isFetching) return;
    running.current = true;
    action.mutate(command);
  };
  if (unavailable || !installationId) return null;
  if (state.isPending)
    return (
      <section className="app-store-open-actions" aria-label={copy('打开应用')}>
        <p role="status">{copy('正在读取操作…')}</p>
      </section>
    );
  if (state.error)
    return (
      <section className="app-store-open-actions" aria-label={copy('打开应用')}>
        <p role="alert">{state.error.message}</p>
        <Button type="text" loading={state.isFetching} onClick={() => void state.refetch()}>
          {copy('重试')}
        </Button>
      </section>
    );
  if (!openAllowed && !sessionAllowed && !calendarAllowed) return null;
  return (
    <section className="app-store-open-actions" aria-label={copy('打开应用')}>
      {calendarAllowed && (
        <AppStoreSystemCalendarAccess
          key={installationFence(state.data)}
          installationId={installationId}
          queryScope={queryScope}
          disabled={state.isFetching || action.isPending}
        />
      )}
      {sessionAllowed && (
        <Button
          type={compact ? 'default' : 'primary'}
          variant={compact ? 'outlined' : undefined}
          disabled={state.isFetching || action.isPending}
          loading={action.isPending && action.variables === 'session'}
          onClick={() => launch('session')}
        >
          {copy('在会话中使用')}
        </Button>
      )}
      {openAllowed && (
        <Button
          type={compact || sessionAllowed ? 'default' : 'primary'}
          variant={compact ? 'outlined' : undefined}
          disabled={state.isFetching || action.isPending}
          loading={action.isPending && action.variables === 'open'}
          onClick={() => launch('open')}
        >
          {copy('打开')}
        </Button>
      )}
      {action.error && <p role="alert">{action.error.message}</p>}
    </section>
  );
}
