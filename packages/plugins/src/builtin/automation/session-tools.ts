import { digest, type AutomationHost, type AutomationActor } from '@keeco/automation';
import { runSubmitSchema } from '@keeco/contracts';
import { isGraphAgentSpec } from '@keeco/agent-platform';
import type { AgentLifecycleService } from '@keeco/agent-platform';
import type { SubmissionResolver } from '@keeco/agent-runtime';
import { conversationAutomationSchema } from './creator.js';

// Nested because `name` is a reserved execution-envelope field. The model
// cannot supply ownership, write keys, notification channels or elevated access.
export { conversationAutomationSchema } from './creator.js';

export function createSessionAutomationTools(options: {
  service(): Pick<AutomationHost, 'list' | 'write'> | null;
  lifecycle: Pick<AgentLifecycleService, 'listInstallations' | 'resolveInstalledConfig'> | null;
  resolver: SubmissionResolver | null;
  workspaceId: string;
}) {
  const service = () => {
    const value = options.service();
    if (!value) throw new Error('automation_unavailable');
    return value;
  };
  const authorizeAgent = async (actor: AutomationActor, agentId: string, prompt: string) => {
    if (!options.lifecycle || !options.resolver) throw new Error('automation_unavailable');
    const installed = await options.lifecycle.resolveInstalledConfig({
      tenantId: actor.tenantId,
      agentId,
      allowGraph: true
    });
    const principal = {
      tenantId: actor.tenantId,
      workspaceId: options.workspaceId,
      subject: { kind: 'user' as const, id: actor.userId },
      source: 'automation' as const,
      delegatedBy: null
    };
    const result = await options.resolver.resolveForSubmission({
      principal,
      scope: principal,
      submission: runSubmitSchema.parse({
        idempotencyKey: 'automation-admission-preview',
        prompt,
        approvalMode: 'always_ask'
      }),
      agent: { agentId, installationId: installed.installation.id },
      existing: null
    });
    if (!result.ok) throw new Error(`automation_agent_unavailable:${result.reason}`);
    const spec = installed.canonicalSpec;
    const research =
      isGraphAgentSpec(spec) &&
      spec.research &&
      result.binding.tools.every((tool) =>
        ['research.fetch', 'report.html'].includes(tool.capability)
      ) &&
      !spec.executionRequirements.sandbox &&
      !spec.pluginBindings.length &&
      !spec.workflowId
        ? spec.research
        : undefined;
    return { agentId, name: spec.metadata.name, ...(research ? { research } : {}) };
  };
  return {
    async catalog(actor: AutomationActor) {
      service();
      if (!options.lifecycle) throw new Error('automation_unavailable');
      const agents = [];
      for (const installation of await options.lifecycle.listInstallations(actor.tenantId)) {
        if (installation.status !== 'installed') continue;
        try {
          agents.push(await authorizeAgent(actor, installation.agentId, '定时任务能力检查'));
        } catch {
          /* No inaccessible agent metadata is exposed. Creation rechecks. */
        }
      }
      return {
        agents,
        resultLocation: '/automations',
        externalNotifications: false,
        guidance:
          '确认频率、时间、IANA 时区、覆盖周期、来源和关键词后再创建。结果保存在定时任务运行记录；不自动发送外部通知。每次运行重新解析当前安装的 Agent/Skill 版本，开始后的执行绑定保持固定。'
      };
    },
    async list(actor: AutomationActor) {
      return { tasks: await service().list(actor, 50, true), href: '/automations' };
    },
    async create(actor: AutomationActor, input: unknown, key: string) {
      const {
        task: { unattendedResearch, researchConsent, ...task }
      } = conversationAutomationSchema.parse(input);
      const host = service();
      const agent = await authorizeAgent(actor, task.agentId, task.prompt);
      if (
        unattendedResearch &&
        (!agent.research || !researchConsent || digest(researchConsent) !== digest(agent.research))
      )
        throw new Error('automation_scoped_research_required');
      const saved = await host.write(actor, {
        ...task,
        source: 'conversation',
        enabled: true,
        permission: unattendedResearch ? 'scoped_research' : 'request_approval',
        ...(unattendedResearch ? { researchConsent: researchConsent! } : {}),
        idempotencyKey: key
      });
      return {
        task: saved,
        saved: true,
        href: '/automations',
        note: unattendedResearch
          ? `已确认限定来源的无人值守研究${researchConsent?.htmlReports ? '与站内 HTML 保存' : ''}；来源或工具扩大时拒绝执行，需重新确认。nextDueAt 是真实调度时间，未来执行尚未发生。结果保存在任务运行记录，不发送外部通知。`
          : 'nextDueAt 是真实调度时间；尚未发生的定时执行不算验证成功。需要工具审批时执行会等待用户。结果保存在任务运行记录，未开启外部发送。'
      };
    }
  };
}
