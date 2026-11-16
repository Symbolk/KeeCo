import { z } from 'zod';
import type { SessionPluginSelection } from './session-plugins.js';

const id = z.uuidv7().regex(/^[0-9a-f-]+$/);
export const subscriptionPlanFields = z.strictObject({
  name: z.string().trim().min(1).max(80),
  sources: z
    .array(z.string().trim().min(1).max(100))
    .min(1)
    .max(12)
    .refine((names) => new Set(names).size === names.length),
  focus: z.string().trim().max(1200)
});
export const subscriptionPlanSchema = subscriptionPlanFields.extend({
  id,
  version: z.number().int().positive()
});
export const subscriptionPlanChoice = z.strictObject({ planId: id.optional() });
export const knowledgeSessionConfig = z.strictObject({ plan: subscriptionPlanSchema.optional() });
export type SubscriptionPlan = z.infer<typeof subscriptionPlanSchema>;
export type SubscriptionPlanDirectory = { sources: string[]; plans: SubscriptionPlan[] };

export function knowledgePlanSelection(
  planId: string
): Extract<SessionPluginSelection, { cordis: unknown }> {
  return {
    cordis: { sourceNamespace: 'bundled', packageKey: 'knowledge-subscription' },
    config: { planId },
    operations: ['knowledge.brief']
  };
}

export function isKnowledgeSubscription(
  selection: SessionPluginSelection
): selection is Extract<SessionPluginSelection, { cordis: unknown }> {
  return (
    'cordis' in selection &&
    selection.cordis.sourceNamespace === 'bundled' &&
    selection.cordis.packageKey === 'knowledge-subscription'
  );
}
