import { SpeechServicesContext } from '@keeco/shared/pluginUI/speech';
import { speechServices } from '@keeco/plugins/builtin/speech/client/services';
import { authSubjectId } from '@keeco/shared/auth/subject';
import { Context, type Fiber, type Plugin } from '@keeco/cordis';
import { useContext, useEffect, useState, type ReactNode } from 'react';
import { useQuery } from '@tanstack/react-query';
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
import { createMemoryUIPlugin } from '@keeco/plugins/builtin/memory/client';
import { createAutomationUIPlugin } from '@keeco/plugins/builtin/automation/client';
import { createModelRoutingUIPlugin } from '@keeco/plugins/builtin/model-routing/client';
import {
  MeetingUIContext,
  MeetingUIRegistry,
  bundledMeetingUIPlugin
} from '@keeco/plugins/builtin/meeting/client';
import {
  createOfficeUIPlugin,
  OFFICE_UI_VERSIONS
} from '@keeco/plugins/builtin/office/client/plugin';
import { createConnectionsUIPlugin } from '@keeco/plugins/builtin/connections/client';
import { ResourceExplorer } from '../workspace/ResourceExplorer';
import { QueryMessage } from '../workspace/WorkspacePanelPrimitives';
import SessionMessageText from '../session/SessionMessageText';

const snapshotSchema = z.object({
  bindings: z.array(
    z.object({
      pluginKey: z.string(),
      version: z.string(),
      active: z.boolean(),
      generation: z.string().nullable()
    })
  )
});
export type UIPluginSnapshot = z.infer<typeof snapshotSchema>;
/** The composition root maps an authenticated descriptor to a trusted local module, never a URL. */
export function createApplicationUI(initial?: UIPluginSnapshot) {
  const root = new Context(),
    registry = new UISurfaceRegistry(root),
    meetings = new MeetingUIRegistry(root);
  const factories = new Map<string, { versions: readonly string[]; create: () => Plugin.Object }>([
    ['keeco.connections', { versions: ['0.1.0'], create: createConnectionsUIPlugin }],
    [
      'keeco.memory',
      {
        versions: ['0.1.0'],
        create: () => createMemoryUIPlugin({ Frame: ResourceExplorer, QueryMessage })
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
  const fibers = new Map<string, { fiber: Fiber; generation: string }>();
  let closed = false;
  let chain: Promise<void> = Promise.resolve();
  const reconcile = (snapshot: UIPluginSnapshot) => {
    chain = chain
      .catch(() => {})
      .then(async () => {
        if (closed) return;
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
        for (const [key, binding] of fibers)
          if (active.get(key)?.generation !== binding.generation) {
            await binding.fiber.dispose();
            fibers.delete(key);
          }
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
    async dispose() {
      closed = true;
      await chain.catch(() => {});
      await Promise.all([...fibers.values()].map((b) => b.fiber.dispose()));
      fibers.clear();
    }
  };
}
let runtime: ReturnType<typeof createApplicationUI> | undefined;
function current() {
  return (runtime ??= createApplicationUI());
}
function SynchronizedUI({ children }: { children: ReactNode }) {
  const instance = current();
  const { user, status } = useAuth();
  const key = authSubjectId(user);
  const [applied, setApplied] = useState<{
    snapshot: UIPluginSnapshot;
    account: string | undefined;
  }>();
  const [failed, setFailed] = useState(false);
  const query = useQuery({
    queryKey: ['ui-plugin-state', key],
    enabled: status === 'authenticated',
    retry: false,
    staleTime: 0,
    refetchInterval: 2000,
    refetchOnWindowFocus: 'always',
    queryFn: async ({ signal }) =>
      snapshotSchema.parse(await apiQuery('/api/v1/ui-plugins', { signal }))
  });
  useEffect(() => {
    let alive = true;
    if (status === 'authenticated' && query.isError) return;
    setFailed(false);
    const data = status === 'authenticated' && !query.isError ? query.data : undefined;
    void instance.reconcile(data ?? { bindings: [] }).then(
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
      {children}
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
