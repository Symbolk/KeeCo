import { Service, type Context, type Plugin } from '@keeco/cordis';
import { z } from 'zod';
import { agentResearchSchema } from '@keeco/contracts';
import { definitionSchema, type AutomationActor } from './contracts/index.js';

/**
 * Authoring tools for scheduled tasks. The scheduler (`@keeco/automation`)
 * remains the only owner of saved tasks and runs; this module owns the
 * model-callable authoring surface and its separate Cordis lifecycle.
 */

export const conversationAutomationSchema = z
  .strictObject({
    task: definitionSchema.pick({ name: true, prompt: true, schedule: true }).extend({
      unattendedResearch: z.boolean().default(false),
      researchConsent: agentResearchSchema.optional(),
      agentId: z.string().trim().min(1).max(256).optional(),
      resources: definitionSchema.shape.resources,
      schedule: definitionSchema.shape.schedule.safeExtend({
        timezone: z.string().trim().min(1).max(128)
      })
    })
  })
  .refine(({ task }) => Boolean(task.agentId) !== Boolean(task.resources?.length), {
    message: '请选择目录中的智能体或插件方案。',
    path: ['task']
  });

/** Authoring port only. The scheduler remains the owner of saved tasks/runs. */
export interface AutomationCreationPort {
  catalog(actor: AutomationActor): Promise<Record<string, unknown>>;
  list(actor: AutomationActor): Promise<Record<string, unknown>>;
  create(
    actor: AutomationActor,
    input: unknown,
    key: string,
    sourceSessionId?: string
  ): Promise<Record<string, unknown>>;
  get(actor: AutomationActor, input: unknown, key?: string): Promise<Record<string, unknown>>;
  update(actor: AutomationActor, input: unknown, key: string): Promise<Record<string, unknown>>;
  pause(actor: AutomationActor, input: unknown, key: string): Promise<Record<string, unknown>>;
  resume(actor: AutomationActor, input: unknown, key: string): Promise<Record<string, unknown>>;
  delete(actor: AutomationActor, input: unknown, key?: string): Promise<Record<string, unknown>>;
  runs(actor: AutomationActor, input: unknown, key?: string): Promise<Record<string, unknown>>;
  guide(actor: AutomationActor, input: unknown, key?: string): Promise<Record<string, unknown>>;
}

const taskIdSchema = z.string().trim().min(1).max(256);
export const automationTargetSchema = z.strictObject({ taskId: taskIdSchema });
export const automationMutationSchema = automationTargetSchema.extend({
  expectedDefinitionDigest: z.string().min(1).max(256)
});
export const automationUpdateSchema = automationMutationSchema.extend({
  changes: conversationAutomationSchema.shape.task
    .omit({ unattendedResearch: true, researchConsent: true })
    .partial()
    .refine((value) => Object.keys(value).length > 0, '请提供修改内容')
});
export const automationRunsSchema = z.strictObject({
  taskId: taskIdSchema.optional(),
  limit: z.number().int().min(1).max(200).default(50)
});

export const automationCreatorTools = [
  {
    operation: 'catalog',
    id: 'automation.catalog',
    title: '查看可用智能体和插件方案',
    sideEffect: 'none',
    schema: z.strictObject({}),
    description:
      '创建定时任务前，读取用户可用的智能体和已启用插件提供的方案。不得编造智能体 ID、通知渠道或保存位置。'
  },
  {
    operation: 'list',
    id: 'automation.list',
    title: '查看任务',
    sideEffect: 'none',
    schema: z.strictObject({}),
    description:
      '读取当前用户已保存的定时任务、启用状态与真实 nextDueAt。创建前检查是否已有任务；修改、暂停、恢复、删除（update/pause/resume/delete/remove）前按名称定位任务。文字描述不代表已保存；用户未要求审计时不展示内部 ID。'
  },
  {
    operation: 'create',
    id: 'automation.create',
    title: '确认创建定时任务',
    sideEffect: 'idempotent',
    schema: conversationAutomationSchema,
    description:
      '默认用简体中文沟通，并编写任务名称和 task.prompt；用户明确要求其他语言时遵循要求，代码、协议字段、URL 和必要的专有名词保持原样。用户选定频率、时间、明确的 IANA 时区、覆盖时段、来源或关键词，以及 automation.catalog 中的执行对象后，创建并启用真实定时任务。用户提到已保存的方案时，按名称从目录选择，将对应 ref 原样放入 task.resources，省略 agentId。不要把方案内容抄进提示词。参数已明确时直接提交创建，工具审批会展示具体配置，不要先另行要求用户确认；仅在关键选择缺失或有歧义时使用 session.question。用户拒绝后停止，不要反复要求确认，除非用户主动要求重试。对于仅做研究的智能体，说明 unattendedResearch=true 只授权读取已发布来源并在产品内保存 HTML。将 automation.catalog 返回的完整 research 原样复制到 task.researchConsent，让用户确认具体页面或目录范围，而非仅确认智能体名称。宿主拒绝已变化的范围，冻结批准的范围并拒绝后续扩大的工具或来源；其他工具仍可能等待审批。task.schedule 保存触发频率、时间和时区。task.prompt 只描述本次触发后立即执行的工作、内容覆盖时段和交付结果，不要求执行者设置或修改定时任务。当前任务的覆盖时段优先于智能体的一般日期默认值，不能把不限日期的指令照搬到近七日报告中。旧资料可以明确标记为背景，不得作为覆盖时段内的更新。不得向外部发送。星期枚举：0 为周日，1 为周一。正常工具审批确认这份精确配置后才保存，不需要评测或优化。只有保存回执才能证明已启用及 nextDueAt，不得声称尚未到期的执行已经发生。'
  },
  {
    operation: 'guide',
    id: 'automation.guide',
    title: '读取自动化技能',
    sideEffect: 'none',
    schema: z.strictObject({}),
    description: '创建或管理自动化前读取配套 Skill，按真实能力、用户授权和持久化回执完成操作。'
  },
  {
    operation: 'get',
    id: 'automation.get',
    title: '查看任务详情',
    sideEffect: 'none',
    schema: automationTargetSchema,
    description:
      '读取任务内容、时间、权限及 definitionDigest。修改、暂停、恢复或删除（update/pause/resume/delete/remove）前核对真实任务；名称相同不得猜测 ID。内部 ID 仅用于调用，用户未要求审计时不要展示。'
  },
  {
    operation: 'update',
    id: 'automation.update',
    title: '修改定时任务',
    sideEffect: 'idempotent',
    schema: automationUpdateSchema,
    description:
      '修改用户指定的任务字段。先读取任务并核对修改内容，通过工具审批后保存；提供原 definitionDigest，冲突时重新读取并确认。保留未修改字段、权限与来源；不能用此工具扩大权限。'
  },
  {
    operation: 'pause',
    id: 'automation.pause',
    title: '暂停定时任务',
    sideEffect: 'idempotent',
    schema: automationMutationSchema,
    description:
      '暂停用户指定的任务并请求取消在途执行。先读取并核对任务，遵循工具审批；暂停不等于所有在途执行已停止。'
  },
  {
    operation: 'resume',
    id: 'automation.resume',
    title: '恢复定时任务',
    sideEffect: 'idempotent',
    schema: automationMutationSchema,
    description:
      '按已保存的内容和时间恢复用户指定任务。先读取并确认具体定义，遵循工具审批，重新校验智能体及权限；单次任务已过期时先修改执行时间。'
  },
  {
    operation: 'delete',
    id: 'automation.delete',
    title: '删除定时任务',
    sideEffect: 'idempotent',
    schema: automationMutationSchema,
    description:
      '删除用户指定的任务，保留运行记录并请求取消在途执行。先使用 automation.list 按名称定位，再用 automation.get 读取任务和 definitionDigest；如未加载这两个工具，先搜索并加载。随后调用本工具并遵循审批。仅在取得删除成功回执后说已删除；不要输出内部 ID 或工具调用过程。'
  },
  {
    operation: 'runs',
    id: 'automation.runs',
    title: '查看任务运行记录',
    sideEffect: 'none',
    schema: automationRunsSchema,
    description:
      '查询任务实际运行状态、失败原因和会话入口。待审批时引导用户打开对应会话处理；只有完成记录能够证明执行完成。'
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
    key: string,
    sourceSessionId?: string
  ) {
    if (!this.active) throw new Error('automation_creator_unavailable');
    const port = this.port();
    if (!port) throw new Error('automation_creator_unavailable');
    const tool = automationCreatorTools.find((entry) => entry.operation === operation)!;
    const parsed = tool.schema.parse(input);
    if (operation === 'create') return port.create(actor, parsed, key, sourceSessionId);
    if (operation === 'catalog' || operation === 'list') return port[operation](actor);
    return port[operation](actor, parsed, key);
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
