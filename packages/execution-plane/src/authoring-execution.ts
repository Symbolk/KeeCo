import { newEntityId } from '@keeco/ids';
import type { AuthoringExecution } from '@keeco/contracts';
import type { ModelToolSpec, ModelResponse, ModelGenerateRequest } from '@keeco/agent-runtime';
type ModelMessage = ModelGenerateRequest['transcript'][number];
type ModelToolCall = NonNullable<ModelResponse['toolCalls']>[number];
import type { CreatorActor } from '@keeco/creator-runtime';

export interface AuthoringToolReceipt extends Record<string, unknown> {
  tool: string;
  callId: string;
  environmentId: string;
  invoked: boolean;
  ok: boolean;
  result: unknown;
}
export interface AuthoringToolSession {
  /** Allocated by the trusted host; one disposable environment per example. */
  id: string;
  tools: ModelToolSpec[];
  invoke(tool: string, args: unknown, callId: string, signal: AbortSignal): Promise<unknown>;
  close(): Promise<void>;
}
export interface AuthoringExecutionPort {
  catalog(actor: CreatorActor): Promise<{
    tools: ModelToolSpec[];
    limitations: string[];
    plugins?: import('@keeco/contracts').SessionPluginSelection[];
  }>;
  /** Capture immutable operation/version facts for a comparative test series. */
  pin?(actor: CreatorActor, policy: AuthoringExecution): Promise<AuthoringExecution>;
  /** Recheck live permission, installation version and actual executor readiness. */
  validate(actor: CreatorActor, policy: AuthoringExecution): Promise<void>;
  open(input: {
    actor: CreatorActor;
    policy: AuthoringExecution;
    signal: AbortSignal;
  }): Promise<AuthoringToolSession>;
}
export interface AuthoringModelTurn {
  transcript: ModelMessage[];
  tools: ModelToolSpec[];
}
export interface AuthoringModelResult {
  content: string;
  totalTokens: number;
  modelFingerprint: string;
  toolCalls?: ModelToolCall[] | undefined;
}

/** The same bounded loop for creator tests and optimizer baseline/candidates.
 * Each model turn is supplied by the caller's governed, budgeted model port. */
export async function executeAuthoringTools(input: {
  port: AuthoringExecutionPort;
  actor: CreatorActor;
  policy: AuthoringExecution;
  prompt: string;
  signal: AbortSignal;
  call(turn: AuthoringModelTurn): Promise<AuthoringModelResult>;
  record?(receipt: AuthoringToolReceipt): void;
}) {
  input.signal.throwIfAborted();
  await input.port.validate(input.actor, input.policy);
  const session = await input.port.open(input);
  const receipts: AuthoringToolReceipt[] = [];
  const callIds = new Set<string>();
  try {
    const names = new Set(session.tools.map((tool) => tool.id));
    if (
      names.size !== session.tools.length ||
      input.policy.tools.some((id) => !names.has(id)) ||
      session.tools.some((tool) => !input.policy.tools.includes(tool.id))
    )
      throw new Error('authoring_tool_catalog_changed');
    const transcript: ModelMessage[] = [{ role: 'user', content: input.prompt }];
    let totalTokens = 0,
      modelFingerprint = '';
    for (let round = 0; round <= input.policy.maxToolCalls; round++) {
      input.signal.throwIfAborted();
      await input.port.validate(input.actor, input.policy);
      const result = await input.call({
        transcript: structuredClone(transcript),
        tools: session.tools
      });
      if (
        !Number.isSafeInteger(result.totalTokens) ||
        result.totalTokens < 0 ||
        !result.modelFingerprint
      )
        throw new Error('authoring_usage_missing');
      totalTokens += result.totalTokens;
      if (modelFingerprint && result.modelFingerprint !== modelFingerprint)
        throw new Error('authoring_model_changed');
      modelFingerprint = result.modelFingerprint;
      const calls = result.toolCalls ?? [];
      if (!calls.length)
        return { content: result.content, totalTokens, modelFingerprint, toolEvidence: receipts };
      if (receipts.length + calls.length > input.policy.maxToolCalls)
        throw new Error('authoring_tool_budget_exhausted');
      transcript.push({ role: 'assistant', content: result.content, toolCalls: calls });
      for (const call of calls) {
        input.signal.throwIfAborted();
        await input.port.validate(input.actor, input.policy);
        // Stop on undeclared calls; model arguments cannot widen authority.
        if (!names.has(call.name)) throw new Error('authoring_tool_not_authorized');
        if (!call.id || callIds.has(call.id)) throw new Error('authoring_tool_call_id_reused');
        callIds.add(call.id);
        const args: unknown = JSON.parse(call.arguments);
        const result = await session.invoke(call.name, args, call.id, input.signal);
        input.signal.throwIfAborted();
        const body =
          result && typeof result === 'object' ? (result as Record<string, unknown>) : {};
        const action =
          body['receipt'] && typeof body['receipt'] === 'object'
            ? (body['receipt'] as Record<string, unknown>)
            : undefined;
        const receipt: AuthoringToolReceipt = {
          tool: call.name,
          callId: call.id,
          environmentId: session.id,
          invoked: true,
          ok:
            !body['error'] &&
            body['opened'] !== false &&
            body['closed'] !== false &&
            body['withheld'] !== true &&
            (!action ||
              (action['execution'] === 'completed' && action['verification'] !== 'failed')) &&
            body['ok'] !== false &&
            body['success'] !== false &&
            body['canceled'] !== true &&
            body['timedOut'] !== true &&
            (!('exitCode' in body) || body['exitCode'] === 0),
          result
        };
        receipts.push(receipt);
        input.record?.(receipt);
        transcript.push({
          role: 'tool',
          toolCallId: call.id,
          toolName: call.name,
          content: JSON.stringify(receipt)
        });
      }
    }
    throw new Error('authoring_tool_budget_exhausted');
  } finally {
    // Cleanup errors must not produce a successful evidence receipt.
    await session.close();
  }
}

export function authoringEvidenceMissing(
  policy: AuthoringExecution,
  receipts: readonly { tool?: unknown; ok?: unknown }[]
): string[] {
  const families = [...new Set(policy.tools.map((tool) => tool.split('.')[0]!))];
  const missing = families.filter(
    (family) =>
      !receipts.some(
        (receipt) =>
          typeof receipt.tool === 'string' &&
          receipt.tool.startsWith(`${family}.`) &&
          receipt.ok === true
      )
  );
  for (const tool of ['project.process.run', 'browser.act', 'computer.act']) {
    if (policy.tools.includes(tool) && !receipts.some((r) => r.tool === tool && r.ok === true))
      missing.push(tool);
  }
  return missing;
}

/** Compose core and plugin executors without making any capability implicit. */
export function combineAuthoringExecutions(
  ports: readonly AuthoringExecutionPort[]
): AuthoringExecutionPort {
  const resolve = async (actor: CreatorActor, policy: AuthoringExecution) => {
    const catalogs = await Promise.all(ports.map((port) => port.catalog(actor)));
    const selected = ports
      .map((port, index) => ({
        port,
        policy: {
          ...policy,
          tools: policy.tools.filter((id) => catalogs[index]!.tools.some((tool) => tool.id === id))
        }
      }))
      .filter((entry) => entry.policy.tools.length);
    for (const id of policy.tools)
      if (selected.filter((entry) => entry.policy.tools.includes(id)).length !== 1)
        throw new Error('authoring_tool_unavailable_or_ambiguous');
    return selected;
  };
  return {
    async catalog(actor) {
      const results = await Promise.all(ports.map((port) => port.catalog(actor)));
      const all = results.flatMap((result) => result.tools);
      return {
        tools: all
          .filter((tool) => all.filter((entry) => entry.id === tool.id).length === 1)
          .map((tool) => ({
            ...tool,
            // Present JSON Schema data without Zod's non-enumerable runtime adapter.
            ...(tool.inputSchema ? { inputSchema: structuredClone(tool.inputSchema) } : {})
          })),
        plugins: results.flatMap((result) => result.plugins ?? []),
        limitations: results.flatMap((result) => result.limitations)
      };
    },
    async pin(actor, policy) {
      let pinned = policy;
      for (const entry of await resolve(actor, policy)) {
        if (entry.port.pin) {
          const captured = await entry.port.pin(actor, entry.policy);
          pinned = { ...pinned, ...(captured.plugins ? { plugins: captured.plugins } : {}) };
        }
      }
      return pinned;
    },
    async validate(actor, policy) {
      for (const entry of await resolve(actor, policy))
        await entry.port.validate(actor, entry.policy);
    },
    async open(input) {
      const sessions: AuthoringToolSession[] = [];
      const close = async () => {
        const results = await Promise.allSettled(sessions.map((session) => session.close()));
        const failure = results.find((result) => result.status === 'rejected');
        if (failure?.status === 'rejected') throw failure.reason;
      };
      try {
        for (const entry of await resolve(input.actor, input.policy))
          sessions.push(await entry.port.open({ ...input, policy: entry.policy }));
        return {
          id: newEntityId(),
          tools: sessions.flatMap((session) => session.tools),
          async invoke(tool, args, callId, signal) {
            const session = sessions.find((entry) => entry.tools.some((spec) => spec.id === tool));
            if (!session) throw new Error('authoring_tool_not_authorized');
            return session.invoke(tool, args, callId, signal);
          },
          close
        };
      } catch (error) {
        await close();
        throw error;
      }
    }
  };
}
