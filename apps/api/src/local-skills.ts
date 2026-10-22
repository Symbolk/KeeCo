import type { Composition } from '@keeco/plugins';
import { createCodingSkillsPlugin } from '@keeco/plugins/builtin/coding';
import { createMeetingSkillsPlugin } from '@keeco/plugins/builtin/meeting-skills';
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

export async function openLocalSkills(options: {
  app: FastifyInstance;
  composition: Composition;
  db: SqliteDatabase;
  artifacts: ArtifactService;
  standard?: StandardPluginService;
  actor(): Promise<{ tenantId: string; userId: string } | null>;
}) {
  const service = new SkillService(
    await SqliteSkillStore.open(options.db),
    undefined,
    artifactsSkillAccess(options.artifacts)
  );
  const publications = new SkillPublicationService(
    service,
    await SqliteSkillPublicationStore.open(options.db)
  );
  const coding = await options.composition.mount({
    name: '@keeco/plugins/builtin/coding',
    plugin: createCodingSkillsPlugin(service)
  });
  const meetings = await options.composition.mount({
    name: '@keeco/plugins/builtin/meeting-skills',
    plugin: createMeetingSkillsPlugin(service)
  });
  registerSkillRoutes(options.app, {
    prepareCatalog: async (tenantId) => {
      await coding.ctx.codingSkills.ensure(tenantId);
      await meetings.ctx.meetingSkills.ensure(tenantId);
    },
    service,
    publications,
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
