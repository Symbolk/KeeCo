import type { BoundSkill, ExecutionPrincipal } from '@keeco/agent-runtime';
import { AppStoreAgentHost, type NativeAgentHost } from './app-store-agent-host.js';
import type { ModelAppStoreSource } from './app-store-model.js';
import type { AppStoreOwner } from '@keeco/contracts';
import {
  AppStoreAgendaHost,
  AppStoreBuiltinHost,
  todosHostDefinition,
  notificationsHostDefinition,
  filesHostDefinition,
  documentsHostDefinition,
  meetingHostDefinition,
  sessionsHostDefinition,
  projectsHostDefinition,
  directoryHostDefinition,
  dataHostDefinition,
  whiteboardHostDefinition,
  type AgendaNativeHost
} from './app-store-agenda-host.js';
import type { SkillAppStoreSource } from './app-store-skill.js';
import { AppStoreSkillHost, type NativeSkillHost } from './app-store-skill-host.js';
import { AppStoreHttpHost, type HttpAppNativeHost } from './app-store-http-host.js';
import { AppStoreFeishuHost, type FeishuAppNativeHost } from './app-store-feishu-host.js';
import { AppStoreOsHost, type OsAppNativeHost } from './app-store-os-host.js';
import { HTTP_APP_SOURCE_KEY } from './app-store-http-definition.js';
import { NATIVE_SKILL_PRODUCER } from '@keeco/skills';
import type { ArtifactService } from '@keeco/artifacts';
import type { AgentAppStoreSource } from './app-store-agent.js';
import { AppStoreError } from '@keeco/app-store';
import { NativeAppStoreSource } from './app-store-native.js';
import type { Pool } from 'pg';
import {
  ExternalPublicationService,
  SqliteExternalPublicationStore,
  PgExternalPublicationStore,
  type ExternalPublicationStore,
  type ExternalContentScanner,
  type ExternalPublicationOptions,
  AppStoreManagementService,
  PgAppStoreCatalog,
  PgAppStoreInstallations,
  SqliteAppStoreCatalog,
  SqliteAppStoreInstallations,
  type AppStoreCatalog,
  type AppStoreInstallations,
  type AppStoreManagementAdapters
} from '@keeco/app-store';
import type { PluginRegistration } from './mount.js';

export interface AppStoreServices {
  readonly catalog: AppStoreCatalog;
  readonly installations: AppStoreInstallations;
  readonly management: AppStoreManagementService;
  attachInsights(insights: NonNullable<AppStoreManagementAdapters['insights']>): void;
  attachSecrets(secrets: NonNullable<AppStoreManagementAdapters['secrets']>): void;
  readonly feishuHost: AppStoreFeishuHost | undefined;
  attachFeishuHost(host: FeishuAppNativeHost): AppStoreFeishuHost;
  attachOsHost(host: OsAppNativeHost): AppStoreOsHost;
  readonly httpHost: AppStoreHttpHost | undefined;
  attachHttpHost(host: HttpAppNativeHost): AppStoreHttpHost;
  readonly nativeSource: NativeAppStoreSource;
  readonly agendaHost: AppStoreAgendaHost | undefined;
  attachAgendaHost(host: AgendaNativeHost): AppStoreAgendaHost;
  readonly todosHost: AppStoreBuiltinHost | undefined;
  attachTodosHost(host: AgendaNativeHost): AppStoreBuiltinHost;
  readonly notificationsHost: AppStoreBuiltinHost | undefined;
  attachNotificationsHost(host: AgendaNativeHost): AppStoreBuiltinHost;
  readonly whiteboardHost: AppStoreBuiltinHost | undefined;
  attachWhiteboardHost(host: AgendaNativeHost): AppStoreBuiltinHost;
  readonly meetingHost: AppStoreBuiltinHost | undefined;
  attachMeetingHost(host: AgendaNativeHost): AppStoreBuiltinHost;
  readonly sessionsHost: AppStoreBuiltinHost | undefined;
  attachSessionsHost(host: AgendaNativeHost): AppStoreBuiltinHost;
  readonly projectsHost: AppStoreBuiltinHost | undefined;
  attachProjectsHost(host: AgendaNativeHost): AppStoreBuiltinHost;
  readonly directoryHost: AppStoreBuiltinHost | undefined;
  attachDirectoryHost(host: AgendaNativeHost): AppStoreBuiltinHost;
  readonly dataHost: AppStoreBuiltinHost | undefined;
  attachDataHost(host: AgendaNativeHost): AppStoreBuiltinHost;
  readonly documentsHost: AppStoreBuiltinHost | undefined;
  attachDocumentsHost(host: AgendaNativeHost): AppStoreBuiltinHost;
  readonly filesHost: AppStoreBuiltinHost | undefined;
  attachFilesHost(host: AgendaNativeHost): AppStoreBuiltinHost;
  readonly externalStore: ExternalPublicationStore;
  readonly externalPublication: ExternalPublicationService | undefined;
  attachExternalPublication(
    artifacts: ArtifactService,
    scanner: ExternalContentScanner | undefined,
    options: ExternalPublicationOptions
  ): ExternalPublicationService;
  attachAgentSource(source: AgentAppStoreSource): void;
  readonly agentHost: AppStoreAgentHost | undefined;
  attachAgentHost(host: NativeAgentHost): AppStoreAgentHost;
  resolveSkillInstallation(
    principal: ExecutionPrincipal,
    id: string,
    skillId?: string,
    installationRevisionId?: string
  ): Promise<BoundSkill>;
  assertSkillInstallation(principal: ExecutionPrincipal, pin: BoundSkill): Promise<void>;
  attachSkillSource(source: SkillAppStoreSource): void;
  verifySkillDependency: SkillAppStoreSource['verifyDependency'];
  verifyInstalledSkillDependency: SkillAppStoreSource['verifyInstalledDependency'];
  readonly skillHost: AppStoreSkillHost | undefined;
  attachSkillHost(host: NativeSkillHost): AppStoreSkillHost;
  attachModelSource(source: ModelAppStoreSource): void;
}
declare module '@keeco/cordis' {
  interface Context {
    appStore: AppStoreServices;
  }
}

/** Borrow the root's database. Cordis owns the service scope, never the shared DB. */
export function appStoreRegistration(
  options: { pool: Pool; adapters?: AppStoreManagementAdapters } | { sqlite: true }
): PluginRegistration {
  return {
    name: '@keeco/app-store',
    plugin: {
      name: 'keeco-app-store',
      ...('sqlite' in options ? { inject: ['sqliteDatabase'] } : {}),
      provide: ['appStore'],
      async apply(ctx) {
        const catalog =
          'sqlite' in options
            ? await SqliteAppStoreCatalog.open(ctx.sqliteDatabase)
            : new PgAppStoreCatalog(options.pool);
        const installations =
          'sqlite' in options
            ? await SqliteAppStoreInstallations.open(ctx.sqliteDatabase)
            : new PgAppStoreInstallations(options.pool);
        const nativeSource = new NativeAppStoreSource(catalog);
        const externalStore =
          'sqlite' in options
            ? await SqliteExternalPublicationStore.open(ctx.sqliteDatabase)
            : new PgExternalPublicationStore(options.pool);
        let externalPublication: ExternalPublicationService | undefined;
        let skillHost: AppStoreSkillHost | undefined;
        let agentHost: AppStoreAgentHost | undefined;
        let feishuHost: AppStoreFeishuHost | undefined;
        const osHosts = new Map<OsAppNativeHost['key'], AppStoreOsHost>();
        let httpHost: AppStoreHttpHost | undefined;
        let disposed = false;
        let insights: AppStoreManagementAdapters['insights'] =
          'sqlite' in options ? undefined : options.adapters?.insights;
        let secrets: AppStoreManagementAdapters['secrets'] =
          'sqlite' in options ? undefined : options.adapters?.secrets;
        let agendaHost: AppStoreAgendaHost | undefined;
        let todosHost: AppStoreBuiltinHost | undefined;
        let whiteboardHost: AppStoreBuiltinHost | undefined;
        let meetingHost: AppStoreBuiltinHost | undefined;
        let sessionsHost: AppStoreBuiltinHost | undefined;
        let projectsHost: AppStoreBuiltinHost | undefined;
        let directoryHost: AppStoreBuiltinHost | undefined;
        let dataHost: AppStoreBuiltinHost | undefined;
        let documentsHost: AppStoreBuiltinHost | undefined;
        let filesHost: AppStoreBuiltinHost | undefined;
        let notificationsHost: AppStoreBuiltinHost | undefined;
        const hosts = () =>
          [
            agendaHost,
            todosHost,
            notificationsHost,
            filesHost,
            documentsHost,
            meetingHost,
            sessionsHost,
            projectsHost,
            directoryHost,
            dataHost,
            whiteboardHost
          ].filter((host): host is AppStoreBuiltinHost => !!host);
        ctx.effect(() => async () => {
          disposed = true;
          await agendaHost?.dispose();
          await todosHost?.dispose();
          await notificationsHost?.dispose();
          await filesHost?.dispose();
          await documentsHost?.dispose();
          await meetingHost?.dispose();
          await sessionsHost?.dispose();
          await projectsHost?.dispose();
          await directoryHost?.dispose();
          await dataHost?.dispose();
          await agentHost?.dispose();
          await skillHost?.dispose();
          await feishuHost?.dispose();
          for (const host of osHosts.values()) await host.dispose();
          await httpHost?.dispose();
          await whiteboardHost?.dispose();
          skillSource?.dispose();
          modelSource?.dispose();
          await externalPublication?.dispose();
        });
        let agentSource: AgentAppStoreSource | undefined;
        let skillSource: SkillAppStoreSource | undefined;
        let modelSource: ModelAppStoreSource | undefined;
        const developerSource = (identity: string) => {
          if (disposed) throw new AppStoreError('app_store_unavailable');
          if (identity === 'keeco.native-agent-builder') return agentSource;
          if (identity === 'keeco.native-skill-builder') return skillSource;
          if (identity === 'keeco.model-descriptor-authoring') return modelSource;
          throw new AppStoreError('app_store_admission_denied');
        };
        // Route by the original installation's published source, never by caller-supplied kind.
        const skillConsumer = async (principal: ExecutionPrincipal, id: string) => {
          if (disposed || !principal.localOwnerAuthentication)
            throw new AppStoreError('app_store_host_unavailable');
          const owner: AppStoreOwner = {
            kind: 'local-owner',
            id: principal.localOwnerAuthentication.ownerId
          };
          const installation = await installations.get(owner, id);
          const revision = installation?.effectiveRevisionId
            ? await installations.getRevision(owner, installation.effectiveRevisionId)
            : null;
          const plan = revision ? await installations.getPlan(owner, revision.planId) : null;
          const sourceOwner = plan && (await catalog.getSourceOwner(plan.itemId));
          const source =
            plan && sourceOwner
              ? await catalog.getSource(sourceOwner, plan.itemId, plan.versionId)
              : null;
          if (source?.sourceIdentity === 'keeco.native-agent-builder' && agentHost)
            return agentHost;
          if (
            (source?.sourceIdentity === NATIVE_SKILL_PRODUCER ||
              source?.sourceIdentity === 'external-upload-v1') &&
            skillHost
          )
            return skillHost;
          throw new AppStoreError('app_store_host_unavailable');
        };
        // Admission is read-only: no tick, recovery, preparation claim or UI command.
        // Both the advisory projection and explicit open re-read these current facts.
        const resolveOpenPath = async (owner: AppStoreOwner, installationId: string) => {
          if (disposed) throw new AppStoreError('app_store_host_unavailable');
          const installation = await installations.get(owner, installationId);
          if (!installation) throw new AppStoreError('app_store_not_found');
          for (const consumer of hosts()) {
            if (consumer.host.owner.kind !== owner.kind || consumer.host.owner.id !== owner.id)
              continue;
            const mapped = await catalog.findSource(
              owner,
              'keeco.native-descriptions',
              consumer.definition.key,
              consumer.definition.revision
            );
            if (mapped?.item.id !== installation.itemId) continue;
            const admitted = await consumer.admitted();
            if (admitted?.installation.id === installationId)
              return { path: consumer.definition.path };
            throw new AppStoreError('app_store_operation_stale');
          }
          if (!('sqlite' in options) && options.adapters?.host?.open)
            return options.adapters.host.open(owner, installationId);
          throw new AppStoreError('app_store_host_unavailable');
        };
        const management = new AppStoreManagementService(catalog, installations, {
          ...('sqlite' in options ? {} : (options.adapters ?? {})),
          secrets: {
            async authorize(owner, references, uses) {
              if (disposed || !secrets) throw new AppStoreError('app_store_unavailable');
              return secrets.authorize(owner, references, uses);
            }
          },
          insights: {
            async usage(installation, query) {
              if (disposed) throw new AppStoreError('app_store_unavailable');
              return insights
                ? insights.usage(installation, query)
                : { available: false, records: [], nextCursor: null };
            },
            async uninstallImpact(installation) {
              if (disposed) throw new AppStoreError('app_store_unavailable');
              return insights
                ? insights.uninstallImpact(installation)
                : {
                    installationId: installation.id,
                    controlRevision: installation.controlRevision,
                    available: false,
                    effects: null,
                    activeRunIds: [],
                    moreActiveRuns: false
                  };
            }
          },
          host: {
            resolve: async (owner, host) =>
              [...hosts(), ...osHosts.values(), skillHost, agentHost, httpHost, feishuHost]
                .filter((consumer) => !!consumer)
                .find(
                  (consumer) =>
                    consumer.host.owner.kind === owner.kind &&
                    consumer.host.owner.id === owner.id &&
                    consumer.host.target.host === host
                )?.host.target ??
              ('sqlite' in options
                ? null
                : ((await options.adapters?.host?.resolve(owner, host)) ?? null)),
            open: resolveOpenPath,
            async sessionSelection(owner, installationId) {
              if (disposed) throw new AppStoreError('app_store_host_unavailable');
              const installation = await installations.get(owner, installationId);
              if (!installation) throw new AppStoreError('app_store_not_found');
              const revision = installation.effectiveRevisionId
                ? await installations.getRevision(owner, installation.effectiveRevisionId)
                : null;
              const plan = revision ? await installations.getPlan(owner, revision.planId) : null;
              const sourceOwner = plan && (await catalog.getSourceOwner(plan.itemId));
              const mapped =
                plan && sourceOwner
                  ? await catalog.getSource(sourceOwner, plan.itemId, plan.versionId)
                  : null;
              if (mapped?.sourceIdentity === 'keeco.native-agent-builder' && agentHost)
                return agentHost.resolveSelection(owner, installationId);
              if (
                !skillHost ||
                (mapped?.sourceIdentity !== NATIVE_SKILL_PRODUCER &&
                  mapped?.sourceIdentity !== 'external-upload-v1')
              )
                throw new AppStoreError('app_store_host_unavailable');
              return { skills: await skillHost.resolveSelections(owner, installationId) };
            },
            async inspectOpen(owner, installationId) {
              await resolveOpenPath(owner, installationId);
              return true;
            },
            async inspectSystemCalendar(owner, installationId) {
              if (disposed) return false;
              const host = osHosts.get('calendar');
              if (!host) return false;
              await host.resolve(owner, installationId);
              return true;
            },
            async inspectFeishuCalendars(owner, installationId) {
              if (disposed || !feishuHost) return false;
              await feishuHost.resolve(owner, installationId);
              return true;
            },
            async validatePlan(plan) {
              if (disposed) throw new AppStoreError('app_store_host_unavailable');
              const sourceOwner = await catalog.getSourceOwner(plan.itemId);
              const mapped =
                sourceOwner && (await catalog.getSource(sourceOwner, plan.itemId, plan.versionId));
              if (
                mapped?.sourceIdentity === 'keeco.native-descriptions' &&
                mapped.sourceKey === 'feishu'
              ) {
                if (!feishuHost) throw new AppStoreError('app_store_host_unavailable');
                await feishuHost.validatePlan(plan);
              }
            },
            async requireSupported(owner, input, target) {
              if (disposed) throw new AppStoreError('app_store_host_unavailable');
              const sourceOwner = await catalog.getSourceOwner(input.itemId);
              const mapped =
                sourceOwner &&
                (await catalog.getSource(sourceOwner, input.itemId, input.versionId));
              if (mapped?.sourceIdentity === 'keeco.native-agent-builder' && agentHost) {
                await agentHost.requireSupported(owner, input, target);
                return;
              }
              if (
                mapped?.sourceIdentity === 'keeco.native-descriptions' &&
                mapped.sourceKey === HTTP_APP_SOURCE_KEY &&
                httpHost
              ) {
                await httpHost.requireSupported(owner, input, target);
                return;
              }
              if (
                (mapped?.sourceIdentity === NATIVE_SKILL_PRODUCER ||
                  mapped?.sourceIdentity === 'external-upload-v1') &&
                skillHost
              ) {
                await skillHost.requireSupported(owner, input, target);
                return;
              }
              if (
                mapped?.sourceIdentity === 'keeco.native-descriptions' &&
                mapped.sourceKey === 'feishu' &&
                feishuHost
              ) {
                await feishuHost.requireSupported(owner, input, target);
                return;
              }
              const consumer = hosts().find((host) => host.definition.key === mapped?.sourceKey);
              if (mapped?.sourceIdentity === 'keeco.os-descriptions') {
                const osHost = [...osHosts.values()].find(
                  (host) => host.host.key === mapped.sourceKey
                );
                if (!osHost) throw new AppStoreError('app_store_host_unavailable');
                await osHost.requireSupported(owner, input, target);
                return;
              }
              if (!consumer) {
                if (!('sqlite' in options) && options.adapters?.host?.requireSupported)
                  return options.adapters.host.requireSupported(owner, input, target);
                throw new AppStoreError('app_store_host_unavailable');
              }
              await consumer.requireSupported(owner, input, target);
            }
          },
          source: {
            async revalidate(owner, graph) {
              if (disposed) throw new AppStoreError('app_store_unavailable');
              for (const node of graph) {
                const sourceOwner = await catalog.getSourceOwner(node.itemId);
                if (!sourceOwner) continue;
                const mapped = await catalog.getSource(sourceOwner, node.itemId, node.versionId);
                if (mapped?.sourceClass === 'developer-tool') {
                  const producer = developerSource(mapped.sourceIdentity);
                  if (!producer) throw new AppStoreError('app_store_unavailable');
                  await producer.revalidate(owner, [node]);
                } else if (mapped?.sourceClass === 'external') {
                  if (!externalPublication) throw new AppStoreError('app_store_unavailable');
                  await externalPublication.source.revalidate(owner, [node]);
                }
              }
            }
          },
          publication: {
            async verify(binding) {
              if (disposed) throw new AppStoreError('app_store_unavailable');
              const mapped = await catalog.getSource(
                binding.owner,
                binding.itemId,
                binding.versionId
              );
              if (mapped) {
                if (mapped.sourceClass === 'developer-tool')
                  return developerSource(mapped.sourceIdentity)?.verify(binding) ?? null;
                if (mapped.sourceClass === 'external')
                  return externalPublication?.source.verify(binding) ?? null;
                return nativeSource.verify(binding);
              }
              return 'sqlite' in options
                ? null
                : (options.adapters?.publication?.verify(binding) ?? null);
            }
          }
        });
        // Publication sources share the existing catalog; runtime preparation remains a separate gate.
        const services: AppStoreServices = {
          catalog,
          installations,
          management,
          attachInsights(adapter) {
            if (disposed || insights) throw new AppStoreError('app_store_unavailable');
            insights = adapter;
          },
          attachSecrets(adapter) {
            if (disposed || secrets) throw new AppStoreError('app_store_unavailable');
            secrets = adapter;
          },
          get feishuHost() {
            return feishuHost;
          },
          attachOsHost(host) {
            if (disposed || osHosts.has(host.key)) throw new AppStoreError('app_store_unavailable');
            const consumer = new AppStoreOsHost(catalog, installations, host);
            osHosts.set(host.key, consumer);
            consumer.start();
            return consumer;
          },
          attachFeishuHost(host) {
            if (disposed || feishuHost) throw new AppStoreError('app_store_unavailable');
            feishuHost = new AppStoreFeishuHost(catalog, installations, host);
            feishuHost.start();
            return feishuHost;
          },
          get httpHost() {
            return httpHost;
          },
          attachHttpHost(host) {
            if (disposed || httpHost) throw new AppStoreError('app_store_unavailable');
            httpHost = new AppStoreHttpHost(catalog, installations, host);
            httpHost.start();
            return httpHost;
          },
          nativeSource,
          get skillHost() {
            return skillHost;
          },
          attachSkillHost(host) {
            if (disposed || skillHost || !skillSource)
              throw new AppStoreError('app_store_unavailable');
            skillHost = new AppStoreSkillHost(catalog, installations, skillSource, host);
            skillHost.start();
            return skillHost;
          },
          get agendaHost() {
            return agendaHost;
          },
          attachAgendaHost(host) {
            if (disposed || agendaHost) throw new AppStoreError('app_store_unavailable');
            agendaHost = new AppStoreAgendaHost(catalog, installations, nativeSource, host);
            agendaHost.start();
            return agendaHost;
          },
          get todosHost() {
            return todosHost;
          },
          attachTodosHost(host) {
            if (disposed || todosHost) throw new AppStoreError('app_store_unavailable');
            todosHost = new AppStoreBuiltinHost(
              catalog,
              installations,
              nativeSource,
              host,
              todosHostDefinition
            );
            todosHost.start();
            return todosHost;
          },
          get notificationsHost() {
            return notificationsHost;
          },
          attachNotificationsHost(host) {
            if (disposed || notificationsHost) throw new AppStoreError('app_store_unavailable');
            notificationsHost = new AppStoreBuiltinHost(
              catalog,
              installations,
              nativeSource,
              host,
              notificationsHostDefinition
            );
            notificationsHost.start();
            return notificationsHost;
          },
          get whiteboardHost() {
            return whiteboardHost;
          },
          attachWhiteboardHost(host) {
            if (disposed || whiteboardHost) throw new AppStoreError('app_store_unavailable');
            whiteboardHost = new AppStoreBuiltinHost(
              catalog,
              installations,
              nativeSource,
              host,
              whiteboardHostDefinition
            );
            whiteboardHost.start();
            return whiteboardHost;
          },
          get meetingHost() {
            return meetingHost;
          },
          attachMeetingHost(host) {
            if (disposed || meetingHost) throw new AppStoreError('app_store_unavailable');
            meetingHost = new AppStoreBuiltinHost(
              catalog,
              installations,
              nativeSource,
              host,
              meetingHostDefinition
            );
            meetingHost.start();
            return meetingHost;
          },
          get sessionsHost() {
            return sessionsHost;
          },
          attachSessionsHost(host) {
            if (disposed || sessionsHost) throw new AppStoreError('app_store_unavailable');
            sessionsHost = new AppStoreBuiltinHost(
              catalog,
              installations,
              nativeSource,
              host,
              sessionsHostDefinition
            );
            sessionsHost.start();
            return sessionsHost;
          },
          get documentsHost() {
            return documentsHost;
          },
          get projectsHost() {
            return projectsHost;
          },
          attachProjectsHost(host) {
            if (disposed || projectsHost) throw new AppStoreError('app_store_unavailable');
            projectsHost = new AppStoreBuiltinHost(
              catalog,
              installations,
              nativeSource,
              host,
              projectsHostDefinition
            );
            projectsHost.start();
            return projectsHost;
          },
          get directoryHost() {
            return directoryHost;
          },
          attachDirectoryHost(host) {
            if (disposed || directoryHost) throw new AppStoreError('app_store_unavailable');
            directoryHost = new AppStoreBuiltinHost(
              catalog,
              installations,
              nativeSource,
              host,
              directoryHostDefinition
            );
            directoryHost.start();
            return directoryHost;
          },
          get dataHost() {
            return dataHost;
          },
          attachDataHost(host) {
            if (disposed || dataHost) throw new AppStoreError('app_store_unavailable');
            dataHost = new AppStoreBuiltinHost(
              catalog,
              installations,
              nativeSource,
              host,
              dataHostDefinition
            );
            dataHost.start();
            return dataHost;
          },
          attachDocumentsHost(host) {
            if (disposed || documentsHost) throw new AppStoreError('app_store_unavailable');
            documentsHost = new AppStoreBuiltinHost(
              catalog,
              installations,
              nativeSource,
              host,
              documentsHostDefinition
            );
            documentsHost.start();
            return documentsHost;
          },
          get filesHost() {
            return filesHost;
          },
          attachFilesHost(host) {
            if (disposed || filesHost) throw new AppStoreError('app_store_unavailable');
            filesHost = new AppStoreBuiltinHost(
              catalog,
              installations,
              nativeSource,
              host,
              filesHostDefinition
            );
            filesHost.start();
            return filesHost;
          },
          externalStore,
          get externalPublication() {
            return externalPublication;
          },
          attachExternalPublication(artifacts, scanner, settings) {
            if (disposed || externalPublication) throw new AppStoreError('app_store_unavailable');
            externalPublication = new ExternalPublicationService(
              catalog,
              externalStore,
              artifacts,
              scanner,
              settings
            );
            externalPublication.start();
            return externalPublication;
          },
          attachModelSource(source) {
            if (disposed) throw new AppStoreError('app_store_unavailable');
            if (modelSource && modelSource !== source)
              throw new AppStoreError('app_store_source_drift');
            modelSource = source;
          },
          verifySkillDependency(...args) {
            if (disposed || !skillSource) throw new AppStoreError('app_store_unavailable');
            return skillSource.verifyDependency(...args);
          },
          verifyInstalledSkillDependency(...args) {
            if (disposed || !skillSource) throw new AppStoreError('app_store_unavailable');
            return skillSource.verifyInstalledDependency(...args);
          },
          attachSkillSource(source) {
            if (disposed) throw new AppStoreError('app_store_unavailable');
            if (skillSource && skillSource !== source)
              throw new AppStoreError('app_store_source_drift');
            skillSource = source;
          },
          get agentHost() {
            return agentHost;
          },
          attachAgentHost(host) {
            if (disposed || agentHost || !agentSource || !skillSource)
              throw new AppStoreError('app_store_unavailable');
            agentHost = new AppStoreAgentHost(
              catalog,
              installations,
              agentSource,
              skillSource,
              host
            );
            agentHost.start();
            return agentHost;
          },
          async resolveSkillInstallation(principal, id, skillId, installationRevisionId) {
            const consumer = await skillConsumer(principal, id);
            return consumer instanceof AppStoreAgentHost
              ? consumer.resolveSkillInstallation(principal, id, skillId, installationRevisionId)
              : consumer.resolveInstallation(principal, id, skillId, installationRevisionId);
          },
          async assertSkillInstallation(principal, pin) {
            if (!pin.storeInstallation) throw new AppStoreError('app_store_admission_denied');
            const consumer = await skillConsumer(principal, pin.storeInstallation.installationId);
            if (consumer instanceof AppStoreAgentHost)
              await consumer.assertSkillInstallation(principal, pin);
            else await consumer.assertInstallation(principal, pin);
          },
          attachAgentSource(source) {
            if (disposed) throw new AppStoreError('app_store_unavailable');
            if (agentSource && agentSource !== source)
              throw new AppStoreError('app_store_source_drift');
            agentSource = source;
          }
        };
        ctx.provide('appStore', services);
      }
    }
  };
}
