import { describe, expect, it, vi } from 'vitest';
import { Context } from '@keeco/cordis';
import {
  createAutomationCreatorPlugin,
  createSessionAutomationTools,
  conversationAutomationSchema
} from '@keeco/automation';
import { createSessionApprovalPolicy } from '@keeco/execution-plane';

const actor = { tenantId: 'tenant', userId: 'owner' };
const input = {
  task: {
    name: 'Agent 周报',
    prompt: '过去七天，只研究指定来源，缺失时说明。',
    agentId: 'installed',
    schedule: { kind: 'weekly', weekdays: [1], time: '09:00', timezone: 'Asia/Shanghai' }
  }
};
function fixture(allowed = true, research = false, extraTool = false) {
  const write = vi.fn(async (_actor, task) => ({
    ...task,
    id: 'persisted',
    nextDueAt: '2026-10-12T01:00:00.000Z'
  }));
  const resolve = vi.fn(async () =>
    allowed
      ? {
          ok: true,
          binding: {
            tools: [
              ...['research.fetch', 'report.html'],
              ...(extraTool ? ['arbitrary.write'] : [])
            ].map((capability) => ({ capability }))
          }
        }
      : { ok: false, reason: 'unauthorized' }
  );
  const tools = createSessionAutomationTools({
    workspaceId: 'workspace',
    service: () => ({ list: vi.fn(async () => []), write }) as never,
    lifecycle: {
      listInstallations: vi.fn(async () => [{ agentId: 'installed', status: 'installed' }]),
      resolveInstalledConfig: vi.fn(async () => ({
        installation: { id: 'installation' },
        canonicalSpec: {
          metadata: { name: '报告助手' },
          ...(research
            ? {
                graph: { schemaVersion: 'agent-graph.tlaic.io/v1alpha1' },
                research: {
                  sources: [{ url: 'https://example.org/research/', scope: 'prefix' }],
                  htmlReports: true
                },
                executionRequirements: { sandbox: false },
                pluginBindings: []
              }
            : {})
        }
      }))
    } as never,
    resolver: { resolveForSubmission: resolve } as never
  });
  return { tools, write, resolve };
}
describe('conversation scheduling authority', () => {
  it('freezes only explicit unattended source consent and refuses extra capabilities', async () => {
    const f = fixture(true, true);
    await f.tools.create(
      actor,
      {
        task: {
          ...input.task,
          unattendedResearch: true,
          researchConsent: {
            sources: [{ url: 'https://example.org/research/', scope: 'prefix' }],
            htmlReports: true
          }
        }
      },
      'reviewed-call'
    );
    await expect(
      f.tools.create(actor, { task: { ...input.task, unattendedResearch: true } }, 'missing-scope')
    ).rejects.toThrow('automation_scoped_research_required');
    await expect(
      f.tools.create(
        actor,
        {
          task: {
            ...input.task,
            unattendedResearch: true,
            researchConsent: {
              sources: [{ url: 'https://different.example/', scope: 'prefix' }],
              htmlReports: true
            }
          }
        },
        'changed-scope'
      )
    ).rejects.toThrow('automation_scoped_research_required');
    expect(f.write).toHaveBeenCalledWith(
      actor,
      expect.objectContaining({
        permission: 'scoped_research',
        researchConsent: {
          sources: [{ url: 'https://example.org/research/', scope: 'prefix' }],
          htmlReports: true
        }
      })
    );
    for (const blocked of [fixture(true), fixture(true, true, true)]) {
      await expect(
        blocked.tools.create(actor, { task: { ...input.task, unattendedResearch: true } }, 'bad')
      ).rejects.toThrow('automation_scoped_research_required');
      expect(blocked.write).not.toHaveBeenCalled();
    }
  });
  it('mounts authoring as an independent Cordis plugin and refuses calls after disposal', async () => {
    const ctx = new Context();
    const f = fixture();
    const mounted = ctx.plugin(createAutomationCreatorPlugin({ port: () => f.tools }));
    await mounted;
    const host = ctx.automationCreator;
    expect(await host.invoke('create', actor, input, 'run:call')).toMatchObject({ saved: true });
    await mounted.dispose();
    await expect(host.invoke('create', actor, input, 'run:other')).rejects.toThrow(
      'automation_creator_unavailable'
    );
    expect(f.write).toHaveBeenCalledTimes(1);
  });
  it('requires explicit timezone and rejects model-owned authority or elevated permissions', () => {
    expect(conversationAutomationSchema.safeParse(input).success).toBe(true);
    for (const task of [
      { ...input.task, permission: 'full_access' },
      { ...input.task, ownerUserId: 'other' },
      { ...input.task, idempotencyKey: 'model-chosen' },
      { ...input.task, schedule: { kind: 'daily', time: '09:00' } },
      { ...input.task, schedule: { ...input.task.schedule, timezone: 'not/a/timezone' } }
    ])
      expect(conversationAutomationSchema.safeParse({ task }).success).toBe(false);
  });
  it('rechecks the installed agent, derives ownership and returns the persisted schedule', async () => {
    const f = fixture();
    expect(await f.tools.catalog(actor)).toMatchObject({
      agents: [{ agentId: 'installed', name: '报告助手' }]
    });
    const result = await f.tools.create(actor, input, 'run:call');
    expect(f.resolve).toHaveBeenLastCalledWith(
      expect.objectContaining({
        principal: expect.objectContaining({
          subject: { kind: 'user', id: 'owner' },
          source: 'automation'
        }),
        agent: { agentId: 'installed', installationId: 'installation' }
      })
    );
    expect(f.write).toHaveBeenCalledWith(actor, {
      ...input.task,
      enabled: true,
      permission: 'request_approval',
      source: 'conversation',
      idempotencyKey: 'run:call'
    });
    expect(result).toMatchObject({
      saved: true,
      task: { id: 'persisted', enabled: true, nextDueAt: '2026-10-12T01:00:00.000Z' }
    });
  });
  it('does not expose or save inaccessible agents and does not waive write approval', async () => {
    const f = fixture(false);
    expect(await f.tools.catalog(actor)).toMatchObject({ agents: [] });
    await expect(f.tools.create(actor, input, 'run:call')).rejects.toMatchObject({
      code: 'automation_agent_unavailable',
      status: 403
    });
    expect(f.write).not.toHaveBeenCalled();
    expect(
      await createSessionApprovalPolicy({ createdInSession: async () => true }).waiver({
        runId: 'run',
        tenantId: 'tenant',
        mode: 'on_demand',
        capabilityId: 'automation.create',
        arguments: input
      })
    ).toBeNull();
  });
});
