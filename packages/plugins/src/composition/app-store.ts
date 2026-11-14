import { archivedApplicationPackages, type ArchivedApplicationPackages } from '@keeco/app-store';
import type { BoundSkill, ExecutionPrincipal } from '@keeco/agent-runtime';
import { AppStoreAgentHost, type NativeAgentHost } from './app-store-agent-host.js';
import type { ModelAppStoreSource } from './app-store-model.js';
import type { AppStoreOwner } from '@keeco/contracts';
import type { SkillAppStoreSource } from './app-store-skill.js';
import { AppStoreSkillHost, type NativeSkillHost } from './app-store-skill-host.js';
import { AppStoreFeishuHost, type FeishuAppNativeHost } from './app-store-feishu-host.js';
import { AppStoreOsHost, type OsAppNativeHost } from './app-store-os-host.js';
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

export interface PluginResourceServices {
  readonly packageArchive: ArchivedApplicationPackages;
  readonly catalog: AppStoreCatalog;
  readonly installations: AppStoreInstallations;
  readonly management: AppStoreManagementService;
  attachInsights(insights: NonNullable<AppStoreManagementAdapters['insights']>): void;
  attachSecrets(secrets: NonNullable<AppStoreManagementAdapters['secrets']>): void;
  readonly feishuHost: AppStoreFeishuHost | undefined;
  attachFeishuHost(host: FeishuAppNativeHost): AppStoreFeishuHost;
  attachOsHost(host: OsAppNativeHost): AppStoreOsHost;
  readonly nativeSource: NativeAppStoreSource;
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
    pluginResources: PluginResourceServices;
  }
}

/** Borrow the root's database. Cordis owns the service scope, never the shared DB. */
export function pluginResourceRegistration(
  options: { pool: Pool; adapters?: AppStoreManagementAdapters } | { sqlite: true }
): PluginRegistration {
  return {
    name: '@keeco/app-store',
    plugin: {
      name: 'keeco-app-store',
      ...('sqlite' in options ? { inject: ['sqliteDatabase'] } : {}),
      provide: ['pluginResources'],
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
        let disposed = false;
        let insights: AppStoreManagementAdapters['insights'] =
          'sqlite' in options ? undefined : options.adapters?.insights;
        let secrets: AppStoreManagementAdapters['secrets'] =
          'sqlite' in options ? undefined : options.adapters?.secrets;
        ctx.effect(() => async () => {
          disposed = true;
          await agentHost?.dispose();
          await skillHost?.dispose();
          await feishuHost?.dispose();
          for (const host of osHosts.values()) await host.dispose();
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
              [...osHosts.values(), skillHost, agentHost, feishuHost]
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
              if (mapped?.sourceIdentity === 'keeco.os-descriptions') {
                const osHost = [...osHosts.values()].find(
                  (host) => host.host.key === mapped.sourceKey
                );
                if (!osHost) throw new AppStoreError('app_store_host_unavailable');
                await osHost.requireSupported(owner, input, target);
                return;
              }
              if (!('sqlite' in options) && options.adapters?.host?.requireSupported)
                return options.adapters.host.requireSupported(owner, input, target);
              throw new AppStoreError('app_store_host_unavailable');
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
        const services: PluginResourceServices = {
          packageArchive: await archivedApplicationPackages(
            'sqlite' in options ? ctx.sqliteDatabase : options.pool
          ),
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
        ctx.provide('pluginResources', services);
      }
    }
  };
}
