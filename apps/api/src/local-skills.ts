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
  prepareMeetingSkills(tenantId: string): Promise<void>;
  actor(): Promise<{ tenantId: string; userId: string } | null>;
}) {
  const { service, publications, owner } =
    options.services ?? (await createLocalSkillServices(options.db, options.artifacts));
  const coding = await options.composition.mount({
    name: '@keeco/plugins/builtin/coding',
    plugin: createCodingPlugin(service)
  });
  registerSkillRoutes(options.app, {
    prepareCatalog: async (tenantId) => {
      await coding.ctx.codingSkills.ensure(tenantId);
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
  return { service, publications, authority: skillAuthorityOf(service) };
}
