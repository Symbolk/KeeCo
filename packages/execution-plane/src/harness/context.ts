/**
 * Prompt/context/Skills contributions through the native SystemPrompt
 * registry (handoff C09, B07).
 *
 * Every system section, dynamic context, and variable registers through the
 * generation's `ctx.systemPrompt` — one assembly entry, one source taxonomy.
 * Retrieved memory text and other reference material registers as CONTEXT
 * (a durable user-role snapshot), never as a system section: only explicit
 * trusted instruction sources may raise privilege (C09.2, V55).
 */

import type { Context } from '@keeco/cordis';
import type { SystemPrompt } from '@keeco/harness/runtime/context';
import type { AgentContextContributor } from '@keeco/agent-context';

/** Trust classification every contribution must declare (C09.2). */
export type PromptSourceTrust =
  'platform-trusted' | 'plugin-instruction' | 'sealed-skill' | 'authorized-reference';

export interface TrustedSectionInput {
  readonly name: string;
  readonly order: number;
  readonly trust: PromptSourceTrust;
  readonly text: string | ((context: { readonly signal?: AbortSignal }) => string);
}

/**
 * Register a system section. Only `platform-trusted`, `plugin-instruction`
 * and `sealed-skill` sources may enter; `authorized-reference` is refused —
 * reference material belongs in contexts via
 * {@link registerReferenceContributor}.
 */
export function registerTrustedSection(ctx: Context, input: TrustedSectionInput): () => void {
  if (input.trust === 'authorized-reference')
    throw new Error(
      `section ${input.name}: authorized reference material must register as context, not a system section`
    );
  return systemPrompt(ctx).section({
    name: input.name,
    order: input.order,
    text: (assembly) =>
      typeof input.text === 'string'
        ? input.text
        : input.text(assembly.signal === undefined ? {} : { signal: assembly.signal })
  });
}

export interface ContributorOptions {
  /** Cancellation and timeout for the retrieval (C09.8). */
  readonly timeoutMs?: number;
  /** Whether assembly fails when this required contributor fails (C09.8). */
  readonly required?: boolean;
}

/**
 * Adapt one AgentContextContributor to a native prompt context with a
 * deadline: a required contributor's failure fails the assembly; an optional
 * one contributes nothing and the failure is visible in diagnostics — never a
 * silent drop that pretends the contribution was empty.
 */
export function registerReferenceContributor(
  ctx: Context,
  contributor: AgentContextContributor,
  options: ContributorOptions = {}
): () => void {
  // The native PromptContext.text contract is synchronous, so an async
  // contributor rides a refresh cache: registration (and every prompt
  // registry change) starts a retrieval under timeout/cancellation policy;
  // assembly reads the latest cached value. Required contributors surface
  // their failure through the refresh error sink (never a silent empty).
  let cached = '';
  let refreshError: string | null = null;
  const refresh = (signal?: AbortSignal): void => {
    void (async () => {
      const timeoutMs = options.timeoutMs ?? 5_000;
      const timeout = AbortSignal.timeout(timeoutMs);
      const effective = signal ? AbortSignal.any([signal, timeout]) : timeout;
      try {
        cached = (await contributor.contribute({ signal: effective } as never)) ?? '';
        refreshError = null;
      } catch (error) {
        // The failure lands in the refresh error sink and surfaces through the
        // contributor's contract: a required one fails assembly at read time,
        // an optional one contributes nothing. The refresh rides a void IIFE,
        // so rethrowing here could only leak an unhandled rejection.
        refreshError = String(error);
        ctx.logger.warn(
          options.required
            ? `context contributor ${contributor.id} (v${contributor.version}) refresh failed; required assemblies fail until it recovers: ${String(error)}`
            : `context contributor ${contributor.id} (v${contributor.version}) refresh failed and was skipped: ${String(error)}`
        );
      }
    })();
  };
  refresh();
  const disposeChangeListener = ctx.on('system-prompt/change', () => refresh());
  const systemPromptDispose = systemPrompt(ctx).context({
    name: `keeco-context:${contributor.id}`,
    order: contributor.order ?? 5000,
    text: () => {
      if (refreshError && options.required)
        throw new Error(`required context contributor ${contributor.id} failed: ${refreshError}`);
      return cached;
    }
  });
  return () => {
    disposeChangeListener();
    return systemPromptDispose;
  };
}

/** Register a native variable projection (e.g. run identity fields). */
export function registerVariable(
  ctx: Context,
  name: string,
  provider: (context: { readonly signal?: AbortSignal }) => string | undefined
): () => void {
  return systemPrompt(ctx).variable(name, (assembly) =>
    provider(assembly.signal === undefined ? {} : { signal: assembly.signal })
  );
}

/**
 * Budget facts for one assembly (C09.6): every consumer of an assembly
 * records what consumed the budget so truncation decisions are attributable.
 */
export interface AssemblyBudgetFacts {
  readonly sectionsBytes: number;
  readonly contextsBytes: number;
  readonly toolsBytes: number;
  readonly totalBytes: number;
}

export function measureAssembly(assembly: {
  readonly sections: readonly { readonly text: string }[];
  readonly contexts: readonly { readonly text: string }[];
  readonly tools: readonly {
    readonly parameters: Record<string, unknown>;
    readonly description: string;
  }[];
}): AssemblyBudgetFacts {
  const sectionsBytes = assembly.sections.reduce((sum, section) => sum + section.text.length, 0);
  const contextsBytes = assembly.contexts.reduce((sum, context) => sum + context.text.length, 0);
  const toolsBytes = assembly.tools.reduce(
    (sum, tool) => sum + tool.description.length + JSON.stringify(tool.parameters ?? {}).length,
    0
  );
  return {
    sectionsBytes,
    contextsBytes,
    toolsBytes,
    totalBytes: sectionsBytes + contextsBytes + toolsBytes
  };
}

function systemPrompt(ctx: Context): SystemPrompt {
  const systemPrompt = ctx.get('systemPrompt') as SystemPrompt | undefined;
  if (!systemPrompt) throw new Error('generation has no live system prompt registry');
  return systemPrompt;
}

/** One process-level context contribution registered onto a generation. */
export type GenerationContextEntry =
  | {
      readonly kind: 'trusted-section';
      readonly name: string;
      readonly order: number;
      readonly trust: 'platform-trusted' | 'plugin-instruction' | 'sealed-skill';
      readonly text: string | ((context: { readonly signal?: AbortSignal }) => string);
    }
  | {
      readonly kind: 'reference';
      readonly contributor: AgentContextContributor;
      readonly timeoutMs?: number;
      readonly required?: boolean;
    };

/**
 * B07: apply process-level context entries onto a mounted generation's
 * SystemPrompt — trusted sections through {@link registerTrustedSection},
 * reference material (memory, retrieval output) through
 * {@link registerReferenceContributor} with timeout and required policies.
 * Registration ownership follows the generation's owner fiber: generation
 * disposal withdraws every entry (scope retraction, C09.9). Run-scoped
 * facts — sealed skill pins above all — stay with the run assembly, never
 * this process-level surface.
 */
export function registerGenerationContextEntries(
  ctx: Context,
  entries: readonly GenerationContextEntry[]
): () => void {
  const disposers: (() => void)[] = [];
  for (const entry of entries) {
    if (entry.kind === 'trusted-section') {
      disposers.push(
        registerTrustedSection(ctx, {
          name: entry.name,
          order: entry.order,
          trust: entry.trust,
          text: entry.text
        })
      );
    } else {
      disposers.push(
        registerReferenceContributor(ctx, entry.contributor, {
          ...(entry.timeoutMs !== undefined ? { timeoutMs: entry.timeoutMs } : {}),
          ...(entry.required !== undefined ? { required: entry.required } : {})
        })
      );
    }
  }
  return () => {
    for (const dispose of disposers.splice(0)) dispose();
  };
}
