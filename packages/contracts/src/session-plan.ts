import { z } from 'zod';

const symbol = z
  .string()
  .regex(/^[A-Za-z][A-Za-z0-9_]{0,31}$/)
  .refine((name) => !Object.hasOwn(Object.prototype, name), 'Reserved plan name');
const reference = z.string().min(1).max(140);
const argument = z.union([
  z.strictObject({ input: reference }),
  z.strictObject({ from: reference }),
  z.strictObject({ literal: z.string().max(256) })
]);

/** The host admits only the two typed, read-only Session operations below. */
export const sessionPlanCall = z.discriminatedUnion('op', [
  z.strictObject({
    id: symbol,
    op: z.literal('session.resource.read'),
    args: z.strictObject({ resourceId: argument, versionRef: argument })
  }),
  z.strictObject({
    id: symbol,
    op: z.literal('session.member.result'),
    args: z.strictObject({ delegationId: argument })
  })
]);
const entries = <T extends z.ZodType>(value: T) => z.record(symbol, value);
const branches = entries(z.array(sessionPlanCall).min(1).max(16));
export const sessionPlanSchema = z.strictObject({
  version: z.literal('session-plan/v1'),
  title: z.string().trim().min(1).max(160),
  inputs: entries(z.string().max(256)),
  steps: z
    .array(
      z.union([
        sessionPlanCall,
        z.strictObject({
          parallel: branches.describe(
            'Provide 2 to 4 named branches. Calls in different branches can run together. Calls in one branch run in order.'
          ),
          join: z.strictObject({
            mode: z.literal('all'),
            export: entries(reference).describe(
              'Map 1 to 16 simple output names (e.g. "digest") to individual "branch.Node.field" references.'
            )
          })
        })
      ])
    )
    .min(1)
    .max(16),
  return: z
    .array(reference)
    .min(1)
    .max(16)
    .describe('Use join export names, or "Node.field" for a sequential step.')
});
export type SessionPlan = z.infer<typeof sessionPlanSchema>;
export type SessionPlanCall = z.infer<typeof sessionPlanCall>;

export function parseSessionPlan(value: unknown): SessionPlan {
  const plan = sessionPlanSchema.parse(value);
  if (
    JSON.stringify(plan).length > 32768 ||
    new TextEncoder().encode(JSON.stringify(plan)).length > 32768 ||
    Object.keys(plan.inputs).length > 32 ||
    new Set(plan.return).size !== plan.return.length
  )
    throw new Error('session_plan_limits');
  let count = 0;
  const ids = new Set<string>();
  for (const step of plan.steps) {
    const lists = 'parallel' in step ? Object.values(step.parallel) : [[step]];
    if (
      'parallel' in step &&
      (lists.length < 2 ||
        lists.length > 4 ||
        Object.keys(step.join.export).length > 16 ||
        !Object.keys(step.join.export).length)
    )
      throw new Error('session_plan_parallel_limits');
    for (const calls of lists)
      for (const call of calls) {
        if (++count > 16 || ids.has(call.id))
          throw new Error('session_plan_duplicate_or_excess_node:' + call.id);
        ids.add(call.id);
      }
  }
  return plan;
}
