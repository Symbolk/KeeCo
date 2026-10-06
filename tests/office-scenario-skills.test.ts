import { describe, expect, it, vi } from 'vitest';
import Fastify from 'fastify';
import { SkillService, InMemorySkillStore } from '@keeco/skills';
import { skillAuthorityOf } from '@keeco/execution-plane';
import {
  sessionOfficeScenarioSchema,
  sessionSubmissionRequestSchema,
  type SessionOfficeScenario
} from '@keeco/contracts';
import {
  createMemorySessionCore,
  InMemorySessionStore,
  InMemorySessionAdmission,
  SessionService,
  type SessionExecutionPort
} from '@keeco/session';
import { ensureOfficeScenarioSkills } from '../apps/api/src/office-scenario-skills.js';
import { registerSessionRoutes } from '../apps/api/src/sessions.js';

const tenant = 'office-test';
const selection: SessionOfficeScenario = { id: 'research', revision: 1 };

describe('office scenario skills', () => {
  it('publishes three real digest-verified skills per scene and reuses pinned revisions', async () => {
    const service = new SkillService(new InMemorySkillStore());
    const authority = skillAuthorityOf(service);
    let common: string | undefined;
    for (const id of [
      'document',
      'research',
      'analysis',
      'meeting',
      'project',
      'presentation'
    ] as const) {
      const pins = await ensureOfficeScenarioSkills(service, tenant, { id, revision: 1 });
      expect(pins).toHaveLength(3);
      if (common) expect(pins[0]!.revisionId).toBe(common);
      common = pins[0]!.revisionId;
      expect(await ensureOfficeScenarioSkills(service, tenant, { id, revision: 1 })).toEqual(pins);
      for (const pin of pins) {
        const revision = await authority.getRevision(tenant, pin.revisionId);
        expect(revision).toMatchObject({
          skillId: pin.skillId,
          status: 'ready',
          revoked: false,
          skillStatus: 'active'
        });
        const instruction = await authority.getInstruction!(tenant, pin.revisionId);
        expect(instruction.text.length).toBeGreaterThan(100);
        expect(instruction.entryContentDigest).toMatch(/^sha256:/);
      }
    }
  });

  it('does not replace a withdrawn skill or read pins across tenants', async () => {
    const service = new SkillService(new InMemorySkillStore());
    const pins = await ensureOfficeScenarioSkills(service, tenant, selection);
    await expect(service.readInstruction('other-tenant', pins[0]!.revisionId)).rejects.toThrow();
    await service.revokeRevision({
      tenantId: tenant,
      revisionId: pins[1]!.revisionId,
      actor: 'admin',
      reasonCode: 'withdrawn'
    });
    await expect(ensureOfficeScenarioSkills(service, tenant, selection)).rejects.toThrow();
  });

  it('accepts only a fixed preset and rejects hidden scene metadata on submission', () => {
    expect(sessionOfficeScenarioSchema.safeParse(selection).success).toBe(true);
    for (const value of [
      { id: 'custom', revision: 1 },
      { ...selection, instructions: 'injected' },
      { ...selection, revision: 2 }
    ])
      expect(sessionOfficeScenarioSchema.safeParse(value).success).toBe(false);
    expect(
      sessionSubmissionRequestSchema.safeParse({
        submissionToken: 'test-office-token-0001',
        kind: 'advance',
        text: '比较资料',
        content: { text: '比较资料', officeScenario: selection }
      }).success
    ).toBe(false);
  });

  it('uses the normal admission path with skill pins while preserving the user message and attachments', async () => {
    const core = createMemorySessionCore();
    const store = new InMemorySessionStore(core);
    const admission = new InMemorySessionAdmission(core);
    const skillService = new SkillService(new InMemorySkillStore());
    const preflight = vi.fn<SessionExecutionPort['preflight']>().mockResolvedValue({ ok: true });
    const submitRun = vi
      .fn<SessionExecutionPort['submitRun']>()
      .mockResolvedValue({ outcome: 'created', runId: 'run-office' });
    const service = new SessionService({
      store,
      admission,
      execution: { preflight, submitRun, cancelRun: async () => true }
    });
    const app = Fastify();
    registerSessionRoutes(app, {
      service,
      store,
      admission,
      scenarioSkills: skillService,
      workspaceId: 'ws',
      resolveActor: () => ({ tenantId: tenant, userId: 'user' })
    });
    try {
      const prepared = await app.inject({
        method: 'POST',
        url: '/api/v1/session-scenarios/prepare',
        payload: selection
      });
      expect(prepared.statusCode).toBe(200);
      const pins = prepared.json().skills;
      expect(pins).toHaveLength(3);
      // A user removes one selected skill before sending. No server auto-adds it.
      const chosen = pins.slice(1);
      const token = (await app.inject({ method: 'POST', url: '/api/v1/session-drafts' })).json()
        .submissionToken;
      const body = {
        submissionToken: token,
        kind: 'advance',
        text: '比较这三篇论文的方法',
        skills: chosen,
        attachmentVersionIds: ['uploaded-paper']
      };
      const response = await app.inject({
        method: 'POST',
        url: '/api/v1/session-inputs',
        payload: body
      });
      expect(response.statusCode).toBe(202);
      const result = response.json();
      expect(preflight).toHaveBeenCalledWith(
        expect.objectContaining({ prompt: body.text, skills: chosen, plugins: [] })
      );
      expect(submitRun).toHaveBeenCalledWith(expect.objectContaining({ prompt: body.text }));
      const input = await admission.getInput(
        { tenantId: tenant },
        result.sessionId,
        result.inputId
      );
      expect(input?.content).toEqual({ text: body.text });
      expect(input?.attachmentVersionIds).toEqual(['uploaded-paper']);
      const replay = await app.inject({
        method: 'POST',
        url: '/api/v1/session-inputs',
        payload: body
      });
      expect(replay.statusCode).toBe(202);
      expect(replay.json().inputId).toBe(result.inputId);
      expect(submitRun).toHaveBeenCalledOnce();
      const conflict = await app.inject({
        method: 'POST',
        url: '/api/v1/session-inputs',
        payload: {
          ...body,
          skills: pins
        }
      });
      expect(conflict.statusCode).toBe(409);
    } finally {
      await app.close();
    }
  });
});
