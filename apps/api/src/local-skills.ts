import { createAutomationSkillsPlugin } from '@keeco/automation/skills';
import type { Composition } from '@keeco/plugins';
import { createCodingPlugin } from '@keeco/plugins/builtin/coding';
import type { FastifyInstance } from 'fastify';
import type { SqliteDatabase } from '@keeco/storage';
import type { ArtifactService } from '@keeco/artifacts';
import type { StandardPluginService } from '@keeco/plugin-platform';
import {
  SkillService,
  SqliteSkillStore,
  SqliteSkillPublicationStore,
  SkillPublicationService
} from '@keeco/plugins/builtin/skills';
import {
  SkillHubClient,
  SkillHubAcquisitionService,
  SqliteSkillHubStore,
  SqliteHubContributionStore,
  type HubSourceConfig
} from '@keeco/plugins/builtin/skills';
import { registerSkillHubRoutes } from './skill-hub.js';
import { platform } from 'node:os';
import { artifactsSkillAccess, skillAuthorityOf } from '@keeco/execution-plane';
import { registerSkillRoutes } from './skill.js';
import { StandardSkillOwner } from './standard-skill-owner.js';
import { SqliteStandardSkillOwnerStore } from './standard-skill-owner-store.js';

export async function createLocalSkillService(db: SqliteDatabase, artifacts: ArtifactService) {
  return new SkillService(
    await SqliteSkillStore.open(db),
    undefined,
    artifactsSkillAccess(artifacts)
  );
}

/** Standard-plugin admission guards mount after the plugin and tool storage migrations. */
export async function createLocalSkillServices(
  db: SqliteDatabase,
  artifacts: ArtifactService,
  existingService?: SkillService
) {
  const service = existingService ?? (await createLocalSkillService(db, artifacts));
  const publications = new SkillPublicationService(
    service,
    await SqliteSkillPublicationStore.open(db)
  );
  const owner = new StandardSkillOwner(
    await SqliteStandardSkillOwnerStore.open(db),
    artifacts,
    service,
    publications
  );
  return { service, publications, owner };
}

export async function openLocalSkills(options: {
  app: FastifyInstance;
  composition: Composition;
  db: SqliteDatabase;
  artifacts: ArtifactService;
  standard?: StandardPluginService;
  services?: Awaited<ReturnType<typeof createLocalSkillServices>>;
  hubSources?: HubSourceConfig[];
  prepareMeetingSkills(tenantId: string): Promise<void>;
  actor(): Promise<{ tenantId: string; userId: string } | null>;
}) {
  const { service, publications, owner } =
    options.services ?? (await createLocalSkillServices(options.db, options.artifacts));
  const coding = await options.composition.mount({
    name: '@keeco/plugins/builtin/coding',
    plugin: createCodingPlugin(service)
  });
  const automation = await options.composition.mount({ name: '@keeco/automation/skills', plugin: createAutomationSkillsPlugin(service) });
  registerSkillRoutes(options.app, {
    prepareCatalog: async (tenantId) => {
      await coding.ctx.codingSkills.ensure(tenantId);
      await automation.ctx.automationSkills.ensure(tenantId);
      await options.prepareMeetingSkills(tenantId);
    },
    service,
    publications,
    standardSkillPublication: (tenantId, key) => owner.publicationOf(tenantId, key),
    ...(options.standard ? { standard: options.standard } : {}),
    enterpriseSource: async () => false,
    resolveActor: (request) => request.localActor,
    authorize: async (actor) => {
      const current = await options.actor();
      return current?.tenantId === actor.tenantId && current.userId === actor.userId;
    }
  });
  const hubClient = new SkillHubClient({
    sources: options.hubSources ?? [
      {
        key: 'community',
        origin: 'https://linkee.ac.cn',
        publishOrigin: 'https://admin.linkee.ac.cn'
      }
    ],
    credentials: { resolveApiKey: async () => null }
  });
  const os = platform();
  const target = {
    operatingSystem: os === 'darwin' || os === 'win32' ? os : ('linux' as const),
    clientType: 'desktop' as const
  };
  const hub = new SkillHubAcquisitionService(
    hubClient,
    service,
    options.artifacts,
    publications,
    await SqliteSkillHubStore.open(options.db),
    { target }
  );
  registerSkillHubRoutes(options.app, {
    target,
    contributions: {
      skills: service,
      artifacts: artifactsSkillAccess(options.artifacts),
      store: await SqliteHubContributionStore.open(options.db)
    },
    clientFor: () => hubClient,
    acquisitionsFor: () => hub,
    credentialWriter: null,
    resolveActor: (request) => request.localActor,
    authorize: async (actor) => {
      const current = await options.actor();
      return current?.tenantId === actor.tenantId && current.userId === actor.userId;
    }
  });
  return { service, publications, hub, hubClient, target, authority: skillAuthorityOf(service) };
}
