import { z } from 'zod';
import type { RunRecord } from '@keeco/agent-runtime';
import { genuiRequestSchema, type GenuiService } from '@keeco/genui';
import { sessionToolContext } from '../tool-context.js';
import type { BuiltinToolContribution } from '../types.js';

/**
 * Interaction surfaces a Session exposes to the model: asking a durable
 * question, discovering GenUI protocols and publishing a real interface.
 *
 * The GenUI service itself stays its own package; this module owns the tool
 * definitions, descriptions and the trusted context derived from the run.
 */

/** The only host service these tools need; resolved per invocation. */
export interface InteractionToolHost {
  genui: GenuiService;
}

const empty = z.strictObject({});

function context(
  resolve: () => InteractionToolHost | null,
  run: RunRecord,
  dispatch?: { readonly callId: string }
) {
  const owners = resolve();
  const ctx = sessionToolContext(run, dispatch);
  if (!owners) throw new Error('session_tool_context_required');
  return { owners, ...ctx };
}

/**
 * Ordered contributions. `session.question` keeps its historical position
 * when the host splices these tools into the native list.
 */
export function interactionNativeTools(
  resolve: () => InteractionToolHost | null
): BuiltinToolContribution[] {
  const publishPrompt: BuiltinToolContribution['run'] = async (input, run, _signal, dispatch) => {
    const ctx = context(resolve, run, dispatch);
    const result = await ctx.owners.genui.interactions.ask(ctx.scope, ctx.actor, ctx.sessionId, {
      sourceKey: ctx.key,
      question: input['question'] as string,
      options: input['choices'] as string[],
      askedByRun: run.id,
      blocking: 'none',
      responseMode: 'respond'
    });
    return {
      questionId: result.question.questionId,
      question: result.question.question,
      published: true,
      replyGuidance:
        'The question is visible. Greet naturally or continue the topic briefly; do not repeat the question or announce a card. Wait for the human response before learning preferences.'
    };
  };
  return [
    {
      id: 'session.question',
      sideEffect: 'idempotent',
      description:
        'Ask a durable question in this conversation. Execution yields until the human answers; the answer resumes this Session through its existing input ledger. Never assume approval.',
      schema: z.strictObject({
        question: z.string().min(1).max(20_000),
        options: z.array(z.string().min(1).max(500)).max(20).optional()
      }),
      async run(input, run, _signal, dispatch) {
        const ctx = context(resolve, run, dispatch);
        if (run.input.sessionContext?.parentRunId)
          throw new Error('child_question_requires_parent: return the question to the parent task');
        const result = await ctx.owners.genui.interactions.ask(
          ctx.scope,
          ctx.actor,
          ctx.sessionId,
          {
            sourceKey: ctx.key,
            question: input['question'] as string,
            askedByRun: run.id,
            blocking: 'run',
            ...(input['options'] ? { options: input['options'] as string[] } : {})
          }
        );
        return {
          questionId: result.question.questionId,
          status: result.question.status,
          awaitingHuman: result.question.status === 'asked',
          ...(result.question.status === 'answered' ? { answer: result.question.answer } : {})
        };
      }
    },
    {
      id: 'genui.catalog',
      description:
        'List installed GenUI protocols with exact versions, JSON schemas, examples and interaction guidance. Use these contracts before generating an interactive message card.',
      schema: empty,
      async run(_input, run, _signal, dispatch) {
        return { protocols: context(resolve, run, dispatch).owners.genui.list() };
      }
    },
    {
      id: 'genui.publish',
      sideEffect: 'idempotent',
      description:
        'Publish a registered GenUI card inside this conversation. Discover exact protocol versions and parameter schemas with genui.catalog. For Baidu use {protocol:"baidu.search",version:"1.0.0",data:{query:"search terms"}}. The user can edit and search; publishing does not fetch results. For a useful personal question use user.prompt@1.0.0 with question and choices. Never invent an approval or claim permission was granted; permission cards come only from real pending execution requests.',
      schema: genuiRequestSchema,
      async run(input, run, _signal, dispatch) {
        const ctx = context(resolve, run, dispatch);
        const request = genuiRequestSchema.parse(input);
        const prepared = ctx.owners.genui.prepare(request);
        if (request.protocol === 'user.prompt')
          return publishPrompt(request.data, run, _signal, dispatch);
        const result = await ctx.owners.genui.publish(ctx.scope, ctx.actor, ctx.sessionId, {
          ...prepared,
          sourceCallId: ctx.callId,
          surfaceId: ctx.callId
        });
        if (result.outcome === 'refused') throw new Error(result.message);
        return {
          surfaceId: result.surface.surfaceId,
          dataRevision: result.surface.dataRevision,
          published: true
        };
      }
    }
  ];
}
