import { LoadFailure } from '@keeco/components/basic/LoadFailure';
import { useEffect, useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import {
  ArrowRight,
  Cable,
  ChevronRight,
  Database,
  Server,
  Share2,
  type LucideIcon
} from 'lucide-react';
import { Modal, StatusSteps, Switch } from '@keeco/components/basic';
import { StatusNotice } from '@keeco/components/basic/StatusNotice';
import {
  PluginAccountRow,
  PluginConnectionSection
} from '@keeco/components/advanced/market/PluginAccountRow';
import { apiCommand, apiGet } from '@keeco/shared/api/client';
import { ApiError, apiProblemCode } from '@keeco/shared/api/errors';
import { createClientIdempotencyKey } from '@keeco/shared/api/idempotency';
import { authSubjectId } from '@keeco/shared/auth/subject';
import { useAuth } from '@keeco/shared/auth';
import { interfaceCopy as copy, useInterfaceLanguage } from '@keeco/shared/interfaceCopy';
import type { MemoryServerStatus } from '../public';
import { useMemoryLibraries } from './useMemoryLibraries';
import { scopedMemoryApi } from './api/scopedMemory';
import { pluginMemoryLibraryHref, pluginMemoryScopeHref, scopedMemorySections } from './sections';
import { memoryStartFailure, memoryStartStages, memoryStartSteps } from './catalogFailure';
import { MemoryManagementDialog, type MemoryManagementTarget } from './MemoryManagementDialog';
import './MemoryPluginOverview.css';

const base = '/api/v1/standard-plugins/builtins/memory';
const serverTitles = {
  starting: '正在启动记忆服务…',
  running: '记忆服务已启动',
  embedded: '内置记忆引擎已就绪',
  stopped: '记忆服务尚未启动',
  unavailable: '记忆服务端不可用',
  failed: '记忆引擎启动失败',
  loading: '正在检查记忆服务',
  unknown: '状态待确认'
} as const;

export function MemoryCoreServer(props: { installed: boolean; busy: boolean }) {
  const { user } = useAuth();
  return (
    <MemoryServicePanel key={JSON.stringify([authSubjectId(user), user?.tenantId])} {...props} />
  );
}

function MemoryServicePanel({ installed, busy }: { installed: boolean; busy: boolean }) {
  const { user } = useAuth();
  const owner = authSubjectId(user);
  const local = user?.kind === 'local-owner';
  const location = useLocation();
  const navigate = useNavigate();
  const client = useQueryClient();
  const here = useRef(true);
  useEffect(() => {
    here.current = true;
    return () => {
      here.current = false;
    };
  }, []);
  // The status carries the stage of a start while it runs; keep reading it for as long.
  const inFlight = useRef(false);
  const language = useInterfaceLanguage();
  const server = useQuery({
    queryKey: ['linkeemem-server', user?.tenantId, owner, installed],
    queryFn: ({ signal }) => apiGet<MemoryServerStatus>(base + '/server', { signal }),
    enabled: !!owner,
    refetchInterval: (q) =>
      inFlight.current || (q.state.data?.localServer ?? q.state.data)?.state === 'starting'
        ? 1000
        : false,
    retry: false
  });
  const { libraries } = useMemoryLibraries();
  const legacy =
    server.data?.state === 'connected' || server.data?.state === 'client' ? server.data : undefined;
  const host = server.data?.localServer ?? (legacy ? undefined : server.data);
  const state = server.isError
    ? 'unknown'
    : server.isPending
      ? 'loading'
      : host?.state === 'client' || host?.state === 'connected'
        ? 'unknown'
        : (host?.state ?? 'stopped');
  const ready = state === 'running' || state === 'embedded';
  const [dialog, setDialog] = useState<MemoryManagementTarget | null>(() =>
    ['#connect-memory', '#detect-memory'].includes(location.hash)
      ? { kind: 'connections', discover: location.hash === '#detect-memory' }
      : null
  );
  const scopes = useQuery({
    queryKey: ['memory-scopes', user?.tenantId, owner],
    queryFn: ({ signal }) => scopedMemoryApi.scopes({ signal }),
    enabled: ready && !!owner,
    retry: false
  });
  const scopeSummary = scopedMemorySections
    .filter(({ value }) => scopes.data?.some((row) => row.kind === value))
    .map(({ label }) => label)
    .join(' · ');
  const connected = libraries.data?.connections?.filter((row) => row.canBrowse) ?? [];
  const libraryHref = ready
    ? pluginMemoryScopeHref()
    : connected.length
      ? pluginMemoryLibraryHref(connected.length === 1 ? connected[0]?.installationId : undefined)
      : undefined;
  const title =
    host?.reason === 'listener' && state === 'failed' ? '对外服务启动失败' : serverTitles[state];
  const refresh = async () => {
    await Promise.all(
      [
        ['linkeemem-server'],
        ['plugin-installations'],
        ['custom-mcp-connectors'],
        ['ui-plugin-state'],
        ['mcp-registry']
      ].map((queryKey) => client.invalidateQueries({ queryKey }))
    );
  };
  const control = useMutation({
    mutationFn: async (action: 'start' | 'stop') => {
      if (action === 'stop') {
        await apiCommand(base + '/server/stop', {});
        return;
      }
      const { server: started } = await apiCommand<{ server: MemoryServerStatus }>(
        base + '/install',
        {
          mode: 'server',
          idempotencyKey: createClientIdempotencyKey('plugin-install')
        }
      );
      if (!['running', 'embedded'].includes(started.state))
        throw new Error('memory_engine_unavailable');
    },
    onSettled: async (_data, error, action) => {
      inFlight.current = false;
      await refresh();
      if (!error && action === 'start' && here.current)
        navigate(pluginMemoryScopeHref(), { state: location.state });
    }
  });
  const blocked = busy || control.isPending;
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    if (!control.isPending) return;
    const timer = window.setTimeout(() => setSlow(true), 1200);
    return () => window.clearTimeout(timer);
  }, [control.isPending]);
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    if (!control.isPending) return;
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [control.isPending]);
  const activity = host?.activity;
  const starting =
    control.isPending && control.variables === 'start' && !!activity && !activity.failure;
  const stage = starting && activity ? activity.stage : undefined;
  const step = stage ? memoryStartSteps.findIndex((item) => item.stages.includes(stage)) : -1;
  const startedAt = activity ? Date.parse(activity.startedAt) : NaN;
  const seconds =
    stage && Number.isFinite(startedAt)
      ? Math.max(0, Math.floor((now - startedAt) / 1000))
      : undefined;
  const progress = copy(control.variables === 'stop' ? '正在停止记忆服务…' : '正在启动记忆服务…');
  // A stopped start keeps its cause with the status, whether the owner asked for it or the host resumed it.
  const recorded = control.isPending ? undefined : activity?.failure;
  const cause = !control.isError
    ? state === 'failed' || state === 'unavailable' || state === 'stopped'
      ? recorded
      : undefined
    : control.variables === 'start'
      ? (recorded ?? {
          code: control.error instanceof ApiError ? (apiProblemCode(control.error) ?? '') : ''
        })
      : undefined;
  const reason = cause && memoryStartFailure(cause, language);
  return (
    <section className="memory-core" data-ready={ready}>
      {state === 'unknown' && (
        <LoadFailure title={copy('无法读取记忆服务状态')} onRetry={server.refetch} />
      )}
      <PluginConnectionSection title={copy('MCP 服务')}>
        <PluginAccountRow
          heading
          name={copy(local ? '本机服务' : '记忆服务')}
          icon={<Server size={18} />}
          status={
            <span className="memory-service-meta">
              <span role="status">
                {control.isPending
                  ? stage
                    ? copy(memoryStartStages[stage])
                    : progress
                  : copy(title)}
              </span>
              {ready && host?.origin && (
                <code aria-label={copy('服务监听地址')}>{host.origin}</code>
              )}
            </span>
          }
        >
          <div className="memory-core-controls">
            {local && (
              <Switch
                aria-label={copy('启用本机记忆服务')}
                checked={ready}
                loading={control.isPending || state === 'starting'}
                disabled={
                  blocked || ['loading', 'starting', 'unknown', 'unavailable'].includes(state)
                }
                onChange={(enabled) => {
                  setSlow(false);
                  inFlight.current = enabled;
                  control.mutate(enabled ? 'start' : 'stop');
                }}
              />
            )}
          </div>
        </PluginAccountRow>
        {control.isError && control.variables === 'stop' ? (
          <StatusNotice as="p" tone="error" role="alert">
            {copy('停止服务失败，请重试。')}
          </StatusNotice>
        ) : (
          reason && (
            <StatusNotice as="p" tone="error" role="alert" className="memory-start-failure">
              {reason.title}
              {reason.detail && <code>{reason.detail}</code>}
            </StatusNotice>
          )
        )}
        {libraryHref && !control.isPending && (
          <Link
            className="memory-setting-card memory-library-entry"
            to={libraryHref}
            state={location.state}
            aria-label={copy('打开记忆')}
          >
            <RowLabel
              icon={Database}
              title={copy('记忆库')}
              detail={ready ? scopeSummary : connected.map((row) => row.name).join(' · ')}
            />
            <span className="memory-open-action">
              {copy('打开记忆')} <ArrowRight size={15} aria-hidden />
            </span>
          </Link>
        )}
        {ready && scopes.isError && (
          <LoadFailure title={copy('无法读取记忆范围。')} onRetry={scopes.refetch} />
        )}
      </PluginConnectionSection>
      <PluginConnectionSection title={copy('共享与连接')}>
        {local && state === 'running' && (
          <button
            type="button"
            className="memory-setting-card"
            aria-haspopup="dialog"
            onClick={() => setDialog({ kind: 'sharing' })}
          >
            <RowLabel
              icon={Share2}
              title={copy('管理共享')}
              detail={copy('按客户端设置记忆范围和读写权限。')}
            />
            <ChevronRight size={16} aria-hidden />
          </button>
        )}
        <button
          type="button"
          className="memory-setting-card"
          aria-haspopup="dialog"
          onClick={() => setDialog({ kind: 'connections' })}
        >
          <RowLabel
            icon={Cable}
            title={copy('连接其他服务端')}
            detail={copy('配置外部 LinkeeMem 服务的地址和凭据。')}
          />
          <ChevronRight size={16} aria-hidden />
        </button>
        {libraries.isError && (
          <LoadFailure title={copy('无法读取独立记忆库')} onRetry={libraries.refetch} />
        )}
      </PluginConnectionSection>
      {dialog && <MemoryManagementDialog target={dialog} onClose={() => setDialog(null)} />}
      {control.isPending && slow && (
        <Modal
          open
          overlaySize="compact"
          title={progress}
          footer={null}
          onCancel={() => setSlow(false)}
        >
          {stage ? (
            <div className="memory-start-progress">
              <div aria-live="polite">
                <StatusSteps
                  direction="vertical"
                  size="small"
                  current={step}
                  items={memoryStartSteps.map((item, index) => ({
                    title: copy(item.title),
                    ...(index === step && item.stages.length > 1
                      ? { description: copy(memoryStartStages[stage]) }
                      : {})
                  }))}
                />
              </div>
              {seconds !== undefined && (
                <p className="memory-start-elapsed">{copy('已用时 {{seconds}} 秒', { seconds })}</p>
              )}
            </div>
          ) : (
            <StatusNotice as="p" tone="loading" role="status">
              {copy('完成后会自动更新服务状态。')}
            </StatusNotice>
          )}
        </Modal>
      )}
    </section>
  );
}

function RowLabel({
  icon: Icon,
  title,
  detail
}: {
  icon: LucideIcon;
  title: string;
  detail?: string;
}) {
  return (
    <span className="memory-setting-label">
      <span className="memory-setting-icon" aria-hidden>
        <Icon size={18} />
      </span>
      <span className="memory-setting-copy">
        <strong>{title}</strong>
        {detail && <small>{detail}</small>}
      </span>
    </span>
  );
}
