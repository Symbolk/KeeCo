import { Service, type Context, type Plugin } from '@keeco/cordis';
import { z } from 'zod';
import { agentResearchSchema } from '@keeco/contracts';
import { definitionSchema, type AutomationActor } from '@keeco/automation';

/**
 * Authoring tools for scheduled tasks. The scheduler (`@keeco/automation`)
 * remains the only owner of saved tasks and runs; this module owns the
 * model-callable authoring surface and its separate Cordis lifecycle.
 */

export const conversationAutomationSchema = z.strictObject({
  task: definitionSchema.pick({ name: true, prompt: true, schedule: true }).extend({
    unattendedResearch: z.boolean().default(false),
    researchConsent: agentResearchSchema.optional(),
    agentId: z.string().trim().min(1).max(256),
    schedule: definitionSchema.shape.schedule.safeExtend({
      timezone: z.string().trim().min(1).max(128)
    })
  })
});

/** Authoring port only. The scheduler remains the owner of saved tasks/runs. */
export interface AutomationCreationPort {
  catalog(actor: AutomationActor): Promise<Record<string, unknown>>;
  list(actor: AutomationActor): Promise<Record<string, unknown>>;
  create(actor: AutomationActor, input: unknown, key: string): Promise<Record<string, unknown>>;
}
export const automationCreatorTools = [
  {
    operation: 'catalog',
    id: 'automation.catalog',
    title: '查看可用智能体',
    sideEffect: 'none',
    schema: z.strictObject({}),
    description:
      '创建定时任务前，读取已授权安装的智能体与实际调度能力。不得编造智能体 ID、通知渠道或保存位置。'
  },
  {
    operation: 'list',
    id: 'automation.list',
    title: '查看任务',
    sideEffect: 'none',
    schema: z.strictObject({}),
    description:
      '读取当前用户已保存的定时任务、启用状态与真实 nextDueAt。创建前先检查是否已有任务；文字描述不代表任务已保存。'
  },
  {
    operation: 'create',
    id: 'automation.create',
    title: '确认创建定时任务',
    sideEffect: 'idempotent',
    schema: conversationAutomationSchema,
    description:
      '默认用简体中文沟通，并编写任务名称和 task.prompt；用户明确要求其他语言时遵循要求，代码、协议字段、URL 和必要的专有名词保持原样。用户选定频率、时间、明确的 IANA 时区、覆盖时段、来源或关键词，以及 automation.catalog 中已安装的智能体后，创建并启用真实定时任务。先展示具体配置，缺少关键选择时使用 session.question。对于仅做研究的智能体，说明 unattendedResearch=true 只授权读取已发布来源并在产品内保存 HTML。将 automation.catalog 返回的完整 research 原样复制到 task.researchConsent，让用户确认具体页面或目录范围，而非仅确认智能体名称。宿主拒绝已变化的范围，冻结批准的范围并拒绝后续扩大的工具或来源；其他工具仍可能等待审批。将确认过的周期要求写入 task.prompt。当前任务的覆盖时段优先于智能体的一般日期默认值，不能把不限日期的指令照搬到近七日报告中。旧资料可以明确标记为背景，不得作为覆盖时段内的更新。不得向外部发送。星期枚举：0 为周日，1 为周一。正常工具审批确认这份精确配置后才保存，不需要评测或优化。只有保存回执才能证明已启用及 nextDueAt，不得声称尚未到期的执行已经发生。'
  }
] as const;

declare module '@keeco/cordis' {
  interface Context {
    automationCreator: AutomationCreatorHost;
  }
}

/** A separate Cordis lifecycle from dispatch. No model-callable approve tool. */
export class AutomationCreatorHost extends Service {
  private active = true;
  constructor(
    ctx: Context,
    private readonly port: () => AutomationCreationPort | null
  ) {
    super(ctx, 'automationCreator');
    ctx.effect(() => () => {
      this.active = false;
    });
  }
  async invoke(
    operation: (typeof automationCreatorTools)[number]['operation'],
    actor: AutomationActor,
    input: unknown,
    key: string
  ) {
    if (!this.active) throw new Error('automation_creator_unavailable');
    const port = this.port();
    if (!port) throw new Error('automation_creator_unavailable');
    const tool = automationCreatorTools.find((entry) => entry.operation === operation)!;
    const parsed = tool.schema.parse(input);
    if (operation === 'create') return port.create(actor, parsed, key);
    return port[operation](actor);
  }
}

export function createAutomationCreatorPlugin(options: {
  port(): AutomationCreationPort | null;
}): Plugin.Object {
  return {
    name: 'keeco-automation-creator',
    apply(ctx) {
      new AutomationCreatorHost(ctx, options.port);
    }
  };
}
