import { useEffect, useLayoutEffect, useRef } from 'react';
import { ApiError } from '@keeco/shared/api/errors';
import { createClientCorrelationToken } from '@keeco/shared/api/idempotency';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useNavigate, useLocation } from 'react-router-dom';
import { Button } from '@keeco/components/basic';
import { apiCommand } from '@keeco/shared/api';
import {
  appStoreApi,
  type AppStoreDetail,
  type AppStoreInstallationDetail
} from '@keeco/shared/api/appStore';
import type { AppStoreInstallation, AppStorePlan } from '@keeco/contracts';

function installationCacheFence(data: AppStoreInstallationDetail | undefined) {
  const value = data?.installation;
  return JSON.stringify([
    value?.id,
    value?.controlRevision,
    value?.effectiveRevisionId,
    value?.desiredState,
    value?.admissionOpen,
    value?.realizationState,
    data?.effective?.revision?.id,
    data?.effective?.version?.id
  ]);
}

export function AppStoreAgendaActions({
  detail,
  installation,
  queryScope,
  unavailable = false,
  readError
}: {
  detail: AppStoreDetail;
  installation?: AppStoreInstallation;
  queryScope: string[];
  unavailable?: boolean;
  readError?: string;
}) {
  const location = useLocation();
  const navigate = useNavigate(),
    client = useQueryClient();
  const state = useQuery({
    queryKey: [...queryScope, 'installation', installation?.id],
    queryFn: ({ signal }) => appStoreApi.installation(installation!.id, signal),
    enabled: !!installation,
    retry: false,
    refetchInterval: (query) =>
      ['pending', 'preparing'].includes(query.state.data?.operation.phase ?? '') ? 500 : false
  });
  const current = state.data?.installation ?? installation,
    operation = state.data?.operation;
  const parentAhead =
    !!installation &&
    !!state.data &&
    installation.controlRevision > state.data.installation.controlRevision;
  const hostUnavailable = detail.installAvailable !== true;
  const readBlocked =
    unavailable ||
    parentAhead ||
    !!readError ||
    !!state.error ||
    (!!installation && (state.isPending || state.isFetching)) ||
    hostUnavailable;
  const ready =
    !readBlocked &&
    current?.desiredState === 'enabled' &&
    current.admissionOpen &&
    current.realizationState === 'ready';
  const legacyPending =
    detail.version.manifest.capabilities.some(
      (capability) =>
        ['todos', 'notifications', 'files', 'documents', 'meeting', 'whiteboard'].includes(
          capability.systemApp ?? ''
        ) && capability.role === 'native'
    ) &&
    !!state.data?.candidate &&
    state.data.candidate.versionId !== detail.version.id &&
    ['pending', 'preparing'].includes(operation?.phase ?? '');
  const pending =
    !readBlocked &&
    !legacyPending &&
    !hostUnavailable &&
    current?.desiredState === 'enabled' &&
    (current.realizationState === 'pending' ||
      operation?.phase === 'pending' ||
      operation?.phase === 'preparing');
  const stopped = current && current.desiredState !== 'enabled';

  const updateAvailable =
    ready &&
    detail.version.manifest.capabilities.some((capability) => capability.systemApp === 'files') &&
    !!state.data?.effective?.version &&
    state.data.effective.version.id !== detail.version.id;
  const domain = detail.version.manifest.capabilities.find(
    (capability) => capability.role === 'native'
  )?.systemApp;
  const expectedPaths: Record<string, string> = {
    whiteboard: '/whiteboards',
    meeting: '/files/meetings',
    documents: '/files?type=document',
    files: '/files',
    sessions: '/session',
    projects: '/projects',
    directory: '/contacts',
    data: '/files/sources',
    notifications: '/notifications',
    todos: '/?homeView=todos',
    agenda: '/session/agenda'
  };
  const fence = JSON.stringify([
    queryScope,
    detail.item.id,
    detail.version.id,
    installation?.id,
    installation?.controlRevision,
    installation?.effectiveRevisionId,
    installation?.desiredState,
    installation?.realizationState,
    installation?.admissionOpen,
    current?.id,
    current?.controlRevision,
    current?.effectiveRevisionId,
    detail.installAvailable,
    current?.desiredState,
    current?.admissionOpen,
    current?.realizationState,
    domain
  ]);
  const mounted = useRef(true),
    running = useRef(false),
    generation = useRef(0);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      generation.current++;
    };
  }, []);
  useLayoutEffect(() => {
    generation.current++;
  }, [fence, readBlocked]);
  type Snapshot = {
    fence: string;
    generation: number;
    cacheFence: string;
    scope: string;
    queryScope: string[];
    itemId: string;
    versionId: string;
    installationId?: string;
    revision?: number;
    domain?: string;
    returnTo: string;
  };
  type Attempt = { snapshot: Snapshot; key: string; planId?: string; sent: boolean };
  const updateAttempt = useRef<Attempt | null>(null);
  const latest = useRef({
    fence,
    readBlocked,
    ready,
    updateAvailable,
    scope: JSON.stringify(queryScope),
    itemId: detail.item.id,
    installationId: current?.id
  });
  latest.current = {
    fence,
    readBlocked,
    ready,
    updateAvailable,
    scope: JSON.stringify(queryScope),
    itemId: detail.item.id,
    installationId: current?.id
  };
  const snapshot = (): Snapshot => ({
    fence,
    generation: generation.current,
    cacheFence: installationCacheFence(state.data),
    scope: JSON.stringify(queryScope),
    queryScope: [...queryScope],
    itemId: detail.item.id,
    versionId: detail.version.id,
    installationId: current?.id,
    revision: current?.controlRevision,
    domain: domain ?? undefined,
    returnTo: location.pathname + location.search
  });
  const sameIdentity = (saved: Snapshot) =>
    mounted.current &&
    latest.current.scope === saved.scope &&
    latest.current.itemId === saved.itemId &&
    latest.current.installationId === saved.installationId;
  const valid = (saved: Snapshot) => {
    if (
      !sameIdentity(saved) ||
      generation.current !== saved.generation ||
      latest.current.fence !== saved.fence ||
      latest.current.readBlocked
    )
      return false;
    if (!saved.installationId) return true;
    // Cache notifications may not have reached React when an awaited command resumes.
    const fresh = client.getQueryState<AppStoreInstallationDetail>([
      ...saved.queryScope,
      'installation',
      saved.installationId
    ]);
    return (
      fresh?.status === 'success' &&
      !fresh.error &&
      fresh.fetchStatus === 'idle' &&
      fresh.data?.installation.id === saved.installationId &&
      installationCacheFence(fresh.data) === saved.cacheFence
    );
  };
  const update = useMutation({
    mutationFn: async (saved: Snapshot) => {
      let attempt = updateAttempt.current;
      let replay = false;
      try {
        if (attempt?.sent) {
          if (!sameIdentity(attempt.snapshot)) throw new Error('请返回原身份和应用核对更新结果。');
          replay = true;
        } else {
          if (!valid(saved) || !latest.current.updateAvailable || !saved.installationId)
            throw new Error('请刷新应用状态后重试。');
          if (
            !attempt ||
            attempt.snapshot.fence !== saved.fence ||
            attempt.snapshot.generation !== saved.generation
          )
            attempt = { snapshot: saved, key: createClientCorrelationToken(), sent: false };
          updateAttempt.current = attempt;
        }
        const base = `/api/v1/app-store/items/${encodeURIComponent(attempt.snapshot.itemId)}/permissions`;
        if (!attempt.planId) {
          const plan = await apiCommand<AppStorePlan>(
            `${base}/update-plan`,
            { versionId: attempt.snapshot.versionId, expectedRevision: attempt.snapshot.revision },
            { inheritTenantScope: false }
          );
          if (
            !valid(attempt.snapshot) ||
            !latest.current.updateAvailable ||
            updateAttempt.current !== attempt
          )
            throw new Error('应用状态已变化，请重新读取后更新。');
          if (
            plan.itemId !== attempt.snapshot.itemId ||
            plan.versionId !== attempt.snapshot.versionId ||
            plan.installationId !== attempt.snapshot.installationId ||
            plan.expectedRevision !== attempt.snapshot.revision
          )
            throw new Error('更新计划与当前应用不匹配，请刷新后重试。');
          attempt.planId = plan.id;
        }
        if (!attempt.sent && (!valid(attempt.snapshot) || !latest.current.updateAvailable))
          throw new Error('应用状态已变化，请重新读取后更新。');
        attempt.sent = true;
        await apiCommand(
          `${base}/update`,
          { planId: attempt.planId, idempotencyKey: attempt.key },
          { inheritTenantScope: false }
        );
        return attempt;
      } catch (error) {
        if (
          attempt &&
          (!attempt.sent ||
            (!replay && error instanceof ApiError && error.status >= 400 && error.status < 500)) &&
          updateAttempt.current === attempt
        )
          updateAttempt.current = null;
        throw error;
      } finally {
        running.current = false;
      }
    },
    onSuccess: async (attempt) => {
      if (updateAttempt.current === attempt) updateAttempt.current = null;
      await client.invalidateQueries({ queryKey: attempt.snapshot.queryScope });
    }
  });
  const action = useMutation({
    mutationFn: async ({ command, saved }: { command: 'open' | 'retry'; saved: Snapshot }) => {
      try {
        if (!valid(saved)) throw new Error('请刷新应用状态后重试。');
        if (command === 'open') {
          if (!saved.installationId || !latest.current.ready)
            throw new Error('请刷新应用状态后重试。');
          const result = await appStoreApi.open(saved.installationId);
          if (!valid(saved) || !latest.current.ready) return saved;
          const expectedPath = saved.domain ? expectedPaths[saved.domain] : undefined;
          if (!expectedPath || result.path !== expectedPath) throw new Error('应用入口暂不可用。');
          void navigate(result.path, {
            state: saved.domain === 'whiteboard' ? { returnTo: saved.returnTo } : undefined
          });
        } else {
          await apiCommand(
            `/api/v1/app-store/items/${encodeURIComponent(saved.itemId)}/permissions/recover`,
            {},
            { inheritTenantScope: false }
          );
        }
        return saved;
      } finally {
        running.current = false;
      }
    },
    onSuccess: async (saved, { command }) => {
      if (command === 'retry') await client.invalidateQueries({ queryKey: saved.queryScope });
    }
  });
  const launch = (command: 'open' | 'retry' | 'update') => {
    if (running.current) return;
    const saved = snapshot();
    const replay = command === 'update' && updateAttempt.current?.sent;
    if (replay ? !sameIdentity(updateAttempt.current!.snapshot) : !valid(saved)) return;
    if (command === 'open' && !ready) return;
    if (command === 'update' && !replay && !updateAvailable) return;
    running.current = true;
    if (command === 'update') update.mutate(saved);
    else action.mutate({ command, saved });
  };
  const uncertain = updateAttempt.current?.sent === true;
  const uncertainHere = uncertain && sameIdentity(updateAttempt.current!.snapshot);
  const actionError =
    action.variables && sameIdentity(action.variables.saved) ? action.error : null;
  const updateError = update.variables && sameIdentity(update.variables) ? update.error : null;
  const working = action.isPending || update.isPending;
  return (
    <section className="app-store-section" aria-label="应用操作">
      <div className="app-store-toolbar">
        {ready ? (
          <Button
            type="primary"
            loading={action.isPending}
            disabled={working || readBlocked || uncertain}
            onClick={() => launch('open')}
          >
            打开
          </Button>
        ) : pending ? (
          <Button type="primary" disabled loading>
            正在准备
          </Button>
        ) : (
          <Button
            type="primary"
            loading={action.isPending}
            disabled={working || readBlocked || uncertain}
            onClick={() => launch('retry')}
          >
            重试
          </Button>
        )}
        {(updateAvailable || uncertain) && (
          <Button
            loading={update.isPending}
            disabled={working || (uncertain ? !uncertainHere : readBlocked)}
            onClick={() => launch('update')}
          >
            更新
          </Button>
        )}
      </div>
      {updateAvailable && (
        <p role="status">更新后，KeeCo可通过当前读取权限及任务声明读取会话附件。</p>
      )}
      {uncertain && !uncertainHere && <p role="status">请返回原身份和应用核对更新结果。</p>}
      {updateError && <p role="alert">{updateError.message}</p>}
      {state.data?.effective?.version && state.data.effective.version.id !== detail.version.id && (
        <p className="app-store-prepared-version">生效版本：{state.data.effective.version.label}</p>
      )}
      {legacyPending && <p role="status">旧版仍在准备。重试将改用当前版本，保留内容和权限。</p>}
      {stopped && <p role="status">{detail.item.name}访问已停止。重试将重新准备，权限不变。</p>}
      {!stopped && current?.realizationState === 'ready' && !current.admissionOpen && (
        <p role="status">访问已关闭</p>
      )}
      {hostUnavailable && (
        <p role="status">
          {detail.item.name}宿主暂不可用。
          <Button
            type="text"
            onClick={() => void client.invalidateQueries({ queryKey: queryScope })}
          >
            刷新状态
          </Button>
        </p>
      )}
      {!current && !hostUnavailable && !unavailable && !readError && !state.error && (
        <p role="status">
          {detail.installAvailable
            ? `正在准备${detail.item.name}`
            : `${detail.item.name}宿主暂不可用。`}
        </p>
      )}
      {(operation?.phase === 'failed' || current?.realizationState === 'failed') && (
        <p role="alert">{detail.item.name}准备失败，请重试。</p>
      )}
      {(actionError || state.error || readError || parentAhead) && (
        <p role="alert">
          {readError ?? (actionError ?? state.error)?.message ?? '安装状态已变化，请刷新状态。'}
          <Button
            type="text"
            onClick={() => void client.invalidateQueries({ queryKey: queryScope })}
          >
            刷新状态
          </Button>
        </p>
      )}
    </section>
  );
}
