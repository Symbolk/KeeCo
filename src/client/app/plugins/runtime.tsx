import {
  PluginMemberViewsContext,
  pluginMemberViewKey,
  type PluginMemberView
} from '@keeco/shared/pluginUI/members';
import { SpeechServicesContext } from '@keeco/shared/pluginUI/speech';
import { speechServices } from '@keeco/plugins/speech/client/services';
import { authSubjectId } from '@keeco/shared/auth/subject';
import { Context, type Fiber, type Plugin } from '@keeco/cordis';
import * as React from 'react';
import * as jsxRuntime from 'react/jsx-runtime';
import { useContext, useEffect, useState, type ReactNode } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { readHostBridge } from '@keeco/shared/host/hostBridge';
import { listenForUIPluginChanges } from './uiPluginRefresh';
import { z } from 'zod';
import { apiQuery } from '@keeco/shared/api/client';
import { useAuth } from '@keeco/shared/auth';
import {
  UISurfaceRegistry,
  UISurfaceProvider,
  RegistryContext,
  UIAvailabilityContext,
  type SurfaceProps
} from '@keeco/shared/pluginUI/index';
import { PluginSurface } from '@keeco/components/advanced/PluginSurface';
import { createMemoryUIPlugin } from '@keeco/plugins/memory/client';
import { createAutomationUIPlugin } from '@keeco/plugins/automation/client';
import { createModelRoutingUIPlugin } from '@keeco/plugins/model-routing/client';
import {
  MeetingUIContext,
  MeetingUIRegistry,
  bundledMeetingUIPlugin
} from '@keeco/plugins/meeting/client';
import { createOfficeUIPlugin, OFFICE_UI_VERSIONS } from '@keeco/plugins/documents/client/plugin';
import { createConnectionsUIPlugin } from '@keeco/plugins/connections/client';
import { ResourceExplorer } from '../workspace/ResourceExplorer';
import { QueryMessage } from '../workspace/WorkspacePanelPrimitives';
import SessionMessageText from '../session/SessionMessageText';
import { pluginClientModuleSchema } from '@keeco/contracts';
import { ClientModuleLoader, type ClientModuleDescriptor } from './clientModules';
import { dshClientPlugin } from './dshClientAdapter';
import { ClientPluginFailuresContext } from './clientStatus';

const snapshotSchema = z.object({
  bindings: z.array(
    z.object({
      pluginKey: z.string(),
      version: z.string(),
      active: z.boolean(),
      generation: z.string().nullable()
    })
  ),
  modules: z.array(pluginClientModuleSchema).optional()
});
export type UIPluginSnapshot = z.infer<typeof snapshotSchema>;
/** Browser factories come from bundled modules or approved content-pinned installations. */
export function createApplicationUI(
  initial?: UIPluginSnapshot,
  options: {
    loader?: Pick<ClientModuleLoader, 'load' | 'dispose'>;
  } = {}
) {
  const root = new Context(),
    registry = new UISurfaceRegistry(root),
    meetings = new MeetingUIRegistry(root);
  const factories = new Map<string, { versions: readonly string[]; create: () => Plugin.Object }>([
    ['keeco.connections', { versions: ['0.1.0'], create: createConnectionsUIPlugin }],
    [
      'keeco.memory',
      {
        versions: ['0.1.0'],
        create: () =>
          createMemoryUIPlugin({
            Frame: ResourceExplorer,
            QueryMessage
          })
      }
    ],
    ['keeco.model-routing', { versions: ['0.1.0'], create: createModelRoutingUIPlugin }],
    ['keeco.meeting', { versions: ['0.1.0'], create: bundledMeetingUIPlugin }],
    [
      'keeco.automation',
      {
        versions: ['0.1.0'],
        create: () =>
          createAutomationUIPlugin({
            Frame: ResourceExplorer,
            QueryMessage,
            MessageText: SessionMessageText
          })
      }
    ],
    ['keeco.office', { versions: OFFICE_UI_VERSIONS, create: createOfficeUIPlugin }]
  ]);
  const fibers = new Map<
    string,
    { fiber: Fiber; generation: string; installationLocal?: boolean; disposeModule?: () => void }
  >();
  const failures = new Map<string, string>();
  const memberViews = new Map<string, PluginMemberView>();
  let loader = options.loader;
  let pending: AbortController | undefined;
  let revision = 0;
  let closed = false;
  let appliedAccount: string | undefined;
  let chain: Promise<void> = Promise.resolve();
  const reconcile = (snapshot: UIPluginSnapshot, account?: string) => {
    const requested = ++revision;
    pending?.abort();
    chain = chain
      .catch(() => {})
      .then(async () => {
        if (closed || requested !== revision) return;
        const loading = new AbortController();
        pending = loading;
        const active = new Map(
          snapshot.bindings
            .filter((b) => {
              const module = factories.get(b.pluginKey);
              return Boolean(
                b.active && b.generation && module && module.versions.includes(b.version)
              );
            })
            .map((b) => [b.pluginKey, b])
        );
        const modules = new Map(
          (snapshot.modules ?? []).map((module) => [
            `installation:${module.installationId}`,
            module
          ])
        );
        // Keep one global dependency name. Additional member clients run in their own Cordis context.
        const sharedNames = new Set<string>();
        const installationLocal = new Set<string>();
        for (const [key, module] of [...modules].sort(
          ([a, left], [b, right]) =>
            Number(!!left.members?.length) - Number(!!right.members?.length) || a.localeCompare(b)
        )) {
          if (sharedNames.has(module.moduleId) && module.members?.length)
            installationLocal.add(key);
          else sharedNames.add(module.moduleId);
        }
        for (const [key, binding] of fibers)
          if (
            appliedAccount !== account ||
            !!binding.installationLocal !== installationLocal.has(key) ||
            (modules.get(key)?.generation ?? active.get(key)?.generation) !== binding.generation
          ) {
            await binding.fiber.dispose();
            binding.disposeModule?.();
            fibers.delete(key);
          }
        appliedAccount = account;
        failures.clear();
        for (const [key, binding] of active)
          if (!fibers.has(key)) {
            const fiber = root.plugin(factories.get(key)!.create());
            try {
              await fiber;
              fibers.set(key, { fiber, generation: binding.generation! });
            } catch (error) {
              await fiber.dispose();
              throw error;
            }
          }
        const waiting = new Map(modules);
        // Dependency order is determined by approved module IDs, never by network timing.
        while (waiting.size && !loading.signal.aborted && !closed) {
          let progressed = false;
          for (const [key, descriptor] of waiting) {
            if (fibers.has(key)) {
              waiting.delete(key);
              progressed = true;
              continue;
            }
            if (
              descriptor.dependencies.some((name) =>
                [...waiting.values()].some((entry) => entry.moduleId === name)
              )
            )
              continue;
            waiting.delete(key);
            progressed = true;
            let loaded: Awaited<ReturnType<ClientModuleLoader['load']>> | undefined;
            let fiber: Fiber | undefined;
            try {
              loader ??= new ClientModuleLoader(document, {
                react: React,
                'react/jsx-runtime': jsxRuntime
              });
              const local = installationLocal.has(key);
              loaded = await loader.load(
                descriptor,
                loading.signal,
                local ? 'installation' : 'shared'
              );
              loading.signal.throwIfAborted();
              const plugin =
                descriptor.format === 'dsh-client-v1'
                  ? dshClientPlugin(loaded.exports, descriptor, registry)
                  : nativeClientPlugin(loaded.exports, descriptor);
              const context = local ? new Context() : root;
              if (local) {
                new UISurfaceRegistry(context);
                new MeetingUIRegistry(context);
              }
              fiber = context.plugin(plugin);
              await fiber;
              loading.signal.throwIfAborted();
              const registered = new Map<string, PluginMemberView>();
              const lifetime = new AbortController();
              const exportedMembers = (
                loaded.exports as { members?: Record<string, unknown> } | null
              )?.members;
              for (const member of descriptor.members ?? []) {
                const View =
                  exportedMembers &&
                  Object.hasOwn(exportedMembers, member.id) &&
                  exportedMembers[member.id];
                if (typeof View !== 'function' || descriptor.format !== 'keeco-client-v1') continue;
                const id = pluginMemberViewKey(
                  descriptor.installationId,
                  descriptor.generation,
                  descriptor.moduleId,
                  member.kind,
                  member.id
                );
                registered.set(id, {
                  View: View as PluginMemberView['View'],
                  signal: lifetime.signal
                });
              }
              for (const [id, view] of registered) memberViews.set(id, view);
              const dispose = loaded.dispose;
              fibers.set(key, {
                fiber,
                generation: descriptor.generation,
                installationLocal: local,
                disposeModule: () => {
                  lifetime.abort();
                  for (const id of registered.keys()) memberViews.delete(id);
                  dispose();
                }
              });
              // Cancellation belongs to the pending attempt only; mounted ownership is the Fiber.
              loaded = undefined;
            } catch {
              await fiber?.dispose();
              loaded?.dispose();
              if (!loading.signal.aborted)
                failures.set(descriptor.installationId, 'client_load_failed');
            }
          }
          if (!progressed) {
            for (const descriptor of waiting.values())
              failures.set(descriptor.installationId, 'client_dependency_cycle');
            break;
          }
        }
        if (pending === loading) pending = undefined;
      });
    return chain;
  };
  // A module being bundled is not evidence that its backend owner is active.
  const ready = reconcile(initial ?? { bindings: [] });
  return {
    registry,
    meetings,
    ready,
    reconcile,
    memberViews: (snapshot?: UIPluginSnapshot) => {
      if (!snapshot) return new Map(memberViews);
      const current = new Map<string, PluginMemberView>();
      for (const module of snapshot.modules ?? []) {
        for (const member of module.members ?? []) {
          const id = pluginMemberViewKey(
            module.installationId,
            module.generation,
            module.moduleId,
            member.kind,
            member.id
          );
          const view = memberViews.get(id);
          if (view && !view.signal.aborted) current.set(id, view);
        }
      }
      return current;
    },
    clientFailures: () => new Map(failures),
    async dispose() {
      closed = true;
      pending?.abort();
      await chain.catch(() => {});
      await Promise.all(
        [...fibers.values()].map(async (b) => {
          await b.fiber.dispose();
          b.disposeModule?.();
        })
      );
      fibers.clear();
      loader?.dispose();
    }
  };
}
function nativeClientPlugin(value: unknown, descriptor: ClientModuleDescriptor): Plugin.Object {
  const source = value as { default?: unknown } | null;
  const plugin = (source?.default ?? source) as Plugin.Object | null;
  if (!plugin || typeof plugin.apply !== 'function')
    throw new Error(`Client plugin has no apply entry: ${descriptor.moduleId}`);
  return plugin;
}
let runtime: ReturnType<typeof createApplicationUI> | undefined;
function current() {
  return (runtime ??= createApplicationUI());
}
function SynchronizedUI({ children }: { children: ReactNode }) {
  const instance = current();
  const { user, status } = useAuth();
  const key = JSON.stringify([authSubjectId(user), user?.tenantId]);
  const [applied, setApplied] = useState<{
    snapshot: UIPluginSnapshot;
    account: string | undefined;
  }>();
  const [failed, setFailed] = useState(false);
  const client = useQueryClient();
  useEffect(() => listenForUIPluginChanges(client), [client]);
  const [activity, setActivity] = useState<{ visible: boolean; capturing: boolean }>();
  useEffect(() => {
    const host = readHostBridge();
    if (!host?.getWindowActivity || !host.onWindowActivity) return;
    let current = true;
    let received = false;
    const release = host.onWindowActivity((state) => {
      received = true;
      setActivity(state);
      if (state.visible) void client.invalidateQueries({ queryKey: ['ui-plugin-state'] });
    });
    void host
      .getWindowActivity()
      .then((state) => {
        if (current && !received) setActivity(state);
      })
      .catch(() => {});
    return () => {
      current = false;
      release();
    };
  }, [client]);
  const query = useQuery({
    queryKey: ['ui-plugin-state', key],
    enabled: status === 'authenticated',
    retry: false,
    staleTime: 0,
    // Local changes invalidate immediately. Reconcile out-of-process changes while visible.
    refetchInterval: !activity || activity.visible || activity.capturing ? 2_000 : false,
    refetchIntervalInBackground: activity?.capturing ?? false,
    refetchOnWindowFocus: 'always',
    queryFn: async ({ signal }) =>
      snapshotSchema.parse(await apiQuery('/api/v1/ui-plugins', { signal }))
  });
  useEffect(() => {
    let alive = true;
    if (status === 'authenticated' && query.isError) return;
    setFailed(false);
    const data = status === 'authenticated' && !query.isError ? query.data : undefined;
    void instance.reconcile(data ?? { bindings: [] }, key).then(
      () => {
        if (alive) setApplied(data ? { snapshot: data, account: key } : undefined);
      },
      () => {
        if (alive) setFailed(true);
      }
    );
    return () => {
      alive = false;
    };
  }, [instance, key, status, query.data, query.isError]);
  useEffect(
    () => () => {
      void instance.reconcile({ bindings: [] });
    },
    [instance]
  );
  return (
    <UIAvailabilityContext.Provider
      value={{
        ready:
          status === 'authenticated' &&
          !failed &&
          !!applied?.snapshot &&
          applied?.account === key &&
          !!query.data,
        error: query.isError || failed,
        managementHref: '/market/plugins?manage=runtime',
        retry: () => {
          void query.refetch();
        }
      }}
    >
      <ClientPluginFailuresContext.Provider value={instance.clientFailures()}>
        <PluginMemberViewsContext.Provider
          value={
            status === 'authenticated' &&
            !failed &&
            !query.isError &&
            !!applied &&
            applied.account === key &&
            query.data
              ? instance.memberViews(query.data)
              : new Map()
          }
        >
          {children}
        </PluginMemberViewsContext.Provider>
      </ClientPluginFailuresContext.Provider>
    </UIAvailabilityContext.Provider>
  );
}
export function ApplicationUIProvider({
  children,
  synchronize = false
}: {
  children: ReactNode;
  synchronize?: boolean;
}) {
  const existing = useContext(RegistryContext);
  if (existing && !synchronize) return <>{children}</>;
  return (
    <SpeechServicesContext.Provider value={speechServices}>
      <UISurfaceProvider value={current().registry}>
        <MeetingUIContext.Provider value={current().meetings}>
          {synchronize ? <SynchronizedUI>{children}</SynchronizedUI> : children}
        </MeetingUIContext.Provider>
      </UISurfaceProvider>
    </SpeechServicesContext.Provider>
  );
}
export function ApplicationSurface(props: SurfaceProps & { slot: string; id: string }) {
  return (
    <ApplicationUIProvider>
      <PluginSurface {...props} />
    </ApplicationUIProvider>
  );
}
if (import.meta.hot)
  import.meta.hot.dispose(() => {
    void runtime?.dispose();
    runtime = undefined;
  });
