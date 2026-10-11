import { Service, type Context, type Plugin } from '@keeco/cordis';
import { z } from 'zod';
import { agentResearchSchema } from '@keeco/contracts';
import { definitionSchema, type AutomationActor } from './types.js';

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
      'Read authorized installed agents and actual scheduling capabilities before creating a recurring task. Never invent an agent ID, notification channel or save location.'
  },
  {
    operation: 'list',
    id: 'automation.list',
    title: '查看任务',
    sideEffect: 'none',
    schema: z.strictObject({}),
    description:
      'Read the current user’s saved schedules, enabled states and actual nextDueAt. Check for an existing task before creating; a description is not a saved schedule.'
  },
  {
    operation: 'create',
    id: 'automation.create',
    title: '确认创建定时任务',
    sideEffect: 'idempotent',
    schema: conversationAutomationSchema,
    description:
      'Create and enable a real schedule after the user chooses its frequency, time, explicit IANA timezone, coverage window, sources/keywords and installed agent from automation.catalog. Show the concrete configuration first; use session.question for missing choices. For a research-only Agent, explain that unattendedResearch=true authorizes only reading its published sources and saving HTML inside the product. Copy the exact research object from automation.catalog into task.researchConsent so the human approves the actual page/directory scope, not only an Agent name. The host rejects a changed scope, freezes the approved scope and refuses future expanded tools/sources. Otherwise tools may wait for approval. Put confirmed recurring requirements in task.prompt. The current task coverage window overrides general Agent date defaults: never copy an unlimited-date instruction into a seven-day report. Older sources may be explicitly labeled background, never presented as updates within that window. No external sending. Weekdays: 0=Sunday, 1=Monday. Ordinary tool approval confirms this exact configuration before saving; no evaluation or optimization needed. Only the saved receipt proves enabled and nextDueAt; never claim a future run happened.'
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
