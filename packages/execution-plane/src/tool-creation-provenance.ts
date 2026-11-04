import { isDeepStrictEqual } from 'node:util';
import { createHash } from 'node:crypto';
import { z } from 'zod';
import {
  executionValueDigest,
  isBindingIntact,
  toolUserArguments,
  type RunStore
} from '@keeco/agent-runtime';
import type { Principal } from '@keeco/contracts';
import type { BuiltinToolContribution } from '@keeco/plugins/builtin';
import type { RunRecord } from '@keeco/agent-runtime';
import { nativeToolParameters } from './harness/tool-parameters.js';

/** Reads existing run/call/dispatch authorities. It records provenance; it grants no operation. */
export function createToolCreationProvenanceReader(options: {
  store: RunStore;
  principalOf(runId: string): Promise<Principal | null>;
  capabilityId: string;
  schema: z.ZodObject;
  /** Exact previously deployed schemas, selected only by the actual frozen dispatch digest. */
  compatibleSchemas?: readonly z.ZodObject[];
  errorCode: string;
  requireSession?: boolean;
}) {
  return async (input: {
    run: RunRecord;
    arguments: Record<string, unknown>;
    dispatch: NonNullable<Parameters<BuiltinToolContribution['run']>[3]>;
  }) => {
    const reference = structuredClone(input.dispatch);
    const argumentsSnapshot = structuredClone(input.arguments);
    const expectedArguments = executionValueDigest(options.schema.parse(argumentsSnapshot));
    const runId = input.run.id;
    const tenantId = input.run.tenantId;
    const bindingDigest = input.run.binding?.closureDigest;
    const session = structuredClone(input.run.input.sessionContext);
    const refused = (reason = 'dispatch'): never => {
      // Fixed diagnostic codes only: never serialize identity, arguments, secrets or fences.
      throw new Error(`${options.errorCode}:${reason}`);
    };
    const argumentsMatch = (value: Record<string, unknown>) => {
      const parsed = options.schema.safeParse(value);
      return parsed.success && executionValueDigest(parsed.data) === expectedArguments;
    };
    const observe = async () => {
      const principal = await options.principalOf(runId);
      const run = await options.store.getRun(runId);
      if (
        !principal ||
        principal.kind !== 'agent-run' ||
        principal.runId !== runId ||
        !run?.binding ||
        !isBindingIntact(run.binding) ||
        run.status !== 'running' ||
        run.barrier.active ||
        run.binding.closureDigest !== bindingDigest ||
        run.tenantId !== tenantId ||
        principal.delegationId !== run.binding.bindingId ||
        principal.scope.tenantId !== run.tenantId ||
        principal.scope.userId !== run.binding.principal.subject.id ||
        !isDeepStrictEqual(run.input.principal, run.binding.principal) ||
        (options.requireSession &&
          (!session?.sessionId ||
            !isDeepStrictEqual(run.input.sessionContext, session) ||
            !(await options.store.revalidateSessionRun?.(runId, session.sessionId))?.ok)) ||
        !run.binding.tools.some(
          (tool) => tool.capability === options.capabilityId && tool.capabilityVersion === '1.0.0'
        )
      )
        return refused('run_identity');
      let attemptId: string;
      let argumentsDigest: string;
      const tool = run.binding.tools.find((entry) => entry.capability === options.capabilityId)!;
      const schemaDigests = new Map<string, z.ZodObject>(
        [options.schema, ...(options.compatibleSchemas ?? [])]
          .filter((schema) => schema.safeParse(argumentsSnapshot).success)
          .map(
            (schema) =>
              [
                `sha256:${createHash('sha256')
                  .update(
                    JSON.stringify(
                      nativeToolParameters(z.toJSONSchema(schema, { io: 'input' }), tool)
                    )
                  )
                  .digest('hex')}`,
                schema
              ] as const
          )
      );
      let selectedSchemaDigest: string | undefined;
      const readLegacy = async () => {
        if (!reference.attemptId) return refused();
        const attempt = await options.store.getAttempt(reference.attemptId);
        const call = (await options.store.listCalls(runId, ['dispatched'])).find(
          (entry) => entry.id === reference.callId
        );
        if (
          !attempt ||
          !call ||
          call.runId !== runId ||
          attempt.runId !== runId ||
          attempt.callId !== call.id ||
          call.kind !== 'tool' ||
          call.capabilityId !== options.capabilityId ||
          call.capabilityVersion !== '1.0.0' ||
          call.sideEffect !== 'idempotent' ||
          call.generation !== run.leaseGeneration ||
          attempt.generation !== run.leaseGeneration ||
          attempt.status !== 'in-flight' ||
          !argumentsMatch(toolUserArguments(call.input)) ||
          !(await options.store.isDispatchCurrent({
            runId,
            callId: call.id,
            attemptId: attempt.id,
            generation: run.leaseGeneration,
            bindingDigest: run.binding!.closureDigest
          }))
        )
          return refused();
        return {
          attemptId: attempt.id,
          argumentsDigest: executionValueDigest(toolUserArguments(call.input))
        };
      };
      if (reference.native) {
        if (
          (reference.native.callId !== reference.callId &&
            reference.native.callId !== `tool:${reference.callId}`) ||
          reference.native.runId !== runId ||
          reference.native.bindingDigest !== bindingDigest ||
          reference.native.generation !== run.leaseGeneration
        )
          return refused();
        const dispatch = await options.store.readNativeToolDispatch(reference.native);
        if (
          dispatch &&
          !schemaDigests.get(dispatch.schemaDigest)?.safeParse(dispatch.arguments).success
        )
          return refused('schema');
        if (
          !dispatch ||
          dispatch.capabilityId !== options.capabilityId ||
          dispatch.capabilityVersion !== '1.0.0' ||
          dispatch.sideEffect !== 'idempotent' ||
          !schemaDigests.has(dispatch.schemaDigest) ||
          !argumentsMatch(dispatch.arguments) ||
          !(Date.parse(dispatch.expiresAt) > Date.now())
        )
          return refused();
        attemptId = reference.native.attemptId;
        selectedSchemaDigest = dispatch.schemaDigest;
        argumentsDigest = executionValueDigest(dispatch.arguments);
      } else {
        const legacy = await readLegacy();
        attemptId = legacy.attemptId;
        argumentsDigest = legacy.argumentsDigest;
      }
      const latest = await options.principalOf(runId);
      if (!isDeepStrictEqual(latest, principal)) return refused();
      if (options.requireSession) {
        const currentRun = await options.store.getRun(runId);
        if (
          !isDeepStrictEqual(currentRun?.input.sessionContext, session) ||
          !(await options.store.revalidateSessionRun?.(runId, session!.sessionId))?.ok
        )
          return refused();
      }
      // Identity checks can await remote state; the original dispatch fence must still be live.
      if (reference.native) {
        const final = await options.store.readNativeToolDispatch(reference.native);
        if (
          !final ||
          final.capabilityId !== options.capabilityId ||
          final.capabilityVersion !== '1.0.0' ||
          final.sideEffect !== 'idempotent' ||
          final.schemaDigest !== selectedSchemaDigest ||
          executionValueDigest(final.arguments) !== argumentsDigest ||
          !(Date.parse(final.expiresAt) > Date.now())
        )
          return refused();
      } else if (!isDeepStrictEqual(await readLegacy(), { attemptId, argumentsDigest }))
        return refused();
      return {
        principal,
        evidence: {
          kind: reference.native ? ('native-tool' as const) : ('ledger-tool' as const),
          runId,
          delegationId: principal.delegationId,
          callId: reference.native?.callId ?? reference.callId,
          attemptId,
          generation: run.leaseGeneration,
          bindingDigest: run.binding.closureDigest,
          capabilityId: options.capabilityId,
          capabilityVersion: '1.0.0',
          argumentsDigest
        }
      };
    };
    const captured = await observe();
    return {
      principal: structuredClone(captured.principal),
      execution: {
        evidence: Object.freeze(structuredClone(captured.evidence)),
        async assertCurrent() {
          const current = await observe();
          if (!isDeepStrictEqual(current, captured)) refused();
        }
      }
    };
  };
}
