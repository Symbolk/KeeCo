import { setTimeout as delay } from 'node:timers/promises';
import { z } from 'zod';
import {
  businessContractSchema,
  businessInputs,
  parseBusinessContract,
  resolveBusinessValue,
  type BusinessAssertion,
  type BusinessTarget
} from '@keeco/browser-use';
import type { BuiltinToolContribution } from '../types.js';

type Invoke = (
  id: string,
  args: Record<string, unknown>,
  ...context: Parameters<BuiltinToolContribution['run']> extends [unknown, ...infer Rest]
    ? Rest
    : never
) => Promise<unknown>;

const nodeSchema = z.object({
  ref: z.string(),
  role: z.string(),
  name: z.string().optional(),
  valuePreview: z.string().optional(),
  actionable: z.boolean().optional(),
  valueTruncated: z.boolean().optional(),
  nameTruncated: z.boolean().optional(),
  sensitive: z.boolean().optional()
});
const observationSchema = z.object({
  resourceId: z.string(),
  observationId: z.string(),
  revision: z.number().int(),
  truncated: z.boolean(),
  parts: z
    .array(
      z.object({
        mode: z.literal('dom'),
        origin: z.string(),
        truncated: z.boolean(),
        nodes: z.array(nodeSchema)
      })
    )
    .min(1)
});
type Observation = z.infer<typeof observationSchema>;

export function observed(raw: unknown, origin: string): Observation {
  const parsed = observationSchema.safeParse(raw);
  if (!parsed.success) throw new Error('business_fresh_observation_unavailable');
  if (parsed.data.truncated || parsed.data.parts.some((part) => part.truncated))
    throw new Error('business_observation_truncated');
  if (parsed.data.parts.some((part) => part.origin !== origin))
    throw new Error('business_page_origin_changed');
  return parsed.data;
}

function uniqueTarget(observation: Observation, target: BusinessTarget) {
  const matches = observation.parts
    .flatMap((part) => part.nodes)
    .filter((node) => node.role === target.role && node.name === target.name);
  if (matches.length !== 1)
    throw new Error(matches.length ? 'business_target_ambiguous' : 'business_target_missing');
  if (matches[0]!.sensitive) throw new Error('business_credentials_require_human_takeover');
  if (matches[0]!.nameTruncated) throw new Error('business_target_name_truncated');
  return matches[0]!;
}

export function assertConditions(
  observation: Observation,
  assertions: BusinessAssertion[],
  inputs: Record<string, string>
) {
  for (const assertion of assertions) {
    const node = uniqueTarget(observation, assertion.target);
    if (
      assertion.value &&
      (node.valueTruncated || node.valuePreview !== resolveBusinessValue(assertion.value, inputs))
    )
      throw new Error('business_value_mismatch');
  }
}

/** No scheduler or authority here: each step remains one ordinary Run tool call. */
export type BusinessStepRecorder = (input: {
  resourceId: string;
  run: Parameters<BuiltinToolContribution['run']>[1];
  callId: string;
  step: string;
  title: string;
  status: string;
  reason?: string;
}) => Promise<void>;

export function businessWebTools(
  invoke: Invoke,
  record?: BusinessStepRecorder,
  expectedResourceId?: string
): BuiltinToolContribution[] {
  return [
    {
      id: 'business_web_validate',
      description:
        '检查通用业务网页契约的结构、参数、语义目标和结果断言。只做结构校验，不访问网页，不证明真实任务成功。',
      schema: z.object({ contract: businessContractSchema }),
      sideEffect: 'none',
      display: { provider: '业务系统', operation: '检查操作契约' },
      async run(args) {
        const contract = parseBusinessContract(args.contract);
        return {
          status: 'valid',
          validation: 'structure_only',
          steps: contract.steps.map(({ key, title, kind }) => ({ key, title, kind }))
        };
      }
    },
    {
      id: 'business_web_step',
      description:
        '在已打开的真实浏览器中执行契约的一个步骤。先观察、唯一定位、校验来源，再执行一次并重新核验。每步使用原有 Browser Use 授权。只有 verified 才可继续；unknown/unverified 绝不能自动重做动作。',
      schema: z.object({
        contract: businessContractSchema,
        inputs: z.record(z.string(), z.string().max(200)),
        step: z.string().min(1).max(64)
      }),
      sideEffect: 'external-unknown',
      display: { provider: '业务系统', operation: '执行并核验步骤' },
      async run(args, run, signal, dispatch) {
        // The dispatch id is assigned by the existing harness, never the plan.
        if (!dispatch) throw new Error('trusted_execution_identity_required');
        const contract = parseBusinessContract(args.contract);
        const inputs = businessInputs(
          contract,
          z.record(z.string(), z.string()).parse(args.inputs)
        );
        const step = contract.steps.find((candidate) => candidate.key === args.step);
        if (!step) throw new Error('business_step_not_found');
        const origin = new URL(contract.entryUrl).origin;
        const call = (id: string, input: Record<string, unknown>) =>
          invoke(id, input, run, signal, dispatch);
        let resourceId: string | undefined = expectedResourceId;
        const observe = async () => {
          const observation = observed(
            await call('browser.observe', { modes: ['dom'], fresh: true, textBudgetBytes: 32768 }),
            origin
          );
          if (resourceId && observation.resourceId !== resourceId)
            throw new Error('business_browser_resource_changed');
          resourceId = observation.resourceId;
          return observation;
        };
        const finish = async (result: Record<string, unknown>) => {
          if (record && resourceId) {
            try {
              await record({
                resourceId,
                run,
                callId: dispatch.callId,
                step: step.key,
                title: step.title,
                status: String(result.status),
                ...(typeof result.reason === 'string' ? { reason: result.reason } : {})
              });
            } catch {
              return { ...result, historyRecorded: false };
            }
          }
          return result;
        };
        let actionStarted = false;
        let receipt: unknown;
        try {
          const before = await observe();
          if (record)
            await record({
              resourceId: before.resourceId,
              run,
              callId: dispatch.callId,
              step: step.key,
              title: step.title,
              status: 'running'
            });
          assertConditions(before, step.before, inputs);
          const node = 'target' in step ? uniqueTarget(before, step.target) : null;
          if (step.kind === 'click' || step.kind === 'fill' || step.kind === 'select') {
            if (!node?.actionable) throw new Error('business_target_not_actionable');
            const target = {
              observationId: before.observationId,
              revision: before.revision,
              targetRef: node.ref
            };
            const action =
              step.kind === 'click'
                ? { kind: 'activate', target }
                : step.kind === 'fill'
                  ? {
                      kind: 'set_text',
                      target,
                      text: resolveBusinessValue(step.value, inputs),
                      mode: 'replace'
                    }
                  : { kind: 'select', target, values: [resolveBusinessValue(step.value, inputs)] };
            actionStarted = true;
            const result = z
              .object({
                receipt: z.object({ execution: z.string(), effect: z.string() }).passthrough(),
                withheld: z.boolean().optional()
              })
              .safeParse(await call('browser.act', { action }));
            if (!result.success || result.data.withheld)
              return finish({
                status: 'unknown',
                step: step.key,
                reason: 'business_action_result_unavailable',
                retryAction: false
              });
            receipt = result.data.receipt;
            if (result.data.receipt.execution !== 'completed')
              return finish({ status: 'unknown', step: step.key, receipt, retryAction: false });
          }
          let lastReason = 'business_postcondition_unverified';
          // Only observations may repeat; an action is never repeated by this interpreter.
          for (let attempt = 0; attempt < 4; attempt++) {
            signal?.throwIfAborted();
            const after = await observe();
            try {
              assertConditions(after, step.after, inputs);
              const output = step.kind === 'read' ? uniqueTarget(after, step.target) : null;
              return finish({
                status: 'verified',
                step: step.key,
                title: step.title,
                verification: 'contract_postconditions',
                observationId: after.observationId,
                ...(receipt ? { receipt } : {}),
                ...(output && step.kind === 'read'
                  ? {
                      output: { [step.output]: output.valuePreview ?? output.name ?? '' },
                      outputTruncated: output.valueTruncated === true
                    }
                  : {})
              });
            } catch (error) {
              lastReason =
                error instanceof Error ? error.message : 'business_postcondition_unverified';
            }
            if (attempt < 3) await delay(250, undefined, signal ? { signal } : undefined);
          }
          return finish({
            status: 'unverified',
            step: step.key,
            reason: lastReason,
            ...(receipt ? { receipt } : {}),
            retryAction: false
          });
        } catch (error) {
          if (signal?.aborted) {
            await finish({ status: 'unknown', reason: 'business_interrupted', step: step.key });
            throw error;
          }
          return finish({
            status: actionStarted ? 'unknown' : 'blocked',
            step: step.key,
            reason:
              error instanceof Error && error.message.startsWith('business_')
                ? error.message
                : 'business_browser_call_failed',
            ...(receipt ? { receipt } : {}),
            retryAction: false
          });
        }
      }
    }
  ];
}
